#include "attitude.h"
#include <math.h>

static const float gravity_mps2 = 9.80665f;
/* Provisional desktop gains (s^-1 and s^-2). Validate against the target IMU. */
static const float proportional_gain = 2.0f;
static const float integral_gain = 0.12f;
static const float bias_limit_rad_s = 0.25f;
/* Accept brief transport jitter, skip discontinuities beyond five nominal steps. */
static const uint32_t max_step_us = 20000U;

static bool finite_vec(vega_vec3 v)
{
    return isfinite(v.x) && isfinite(v.y) && isfinite(v.z);
}

static vega_vec3 cross(vega_vec3 a, vega_vec3 b)
{
    return (vega_vec3){a.y * b.z - a.z * b.y,
                       a.z * b.x - a.x * b.z,
                       a.x * b.y - a.y * b.x};
}

static float clamp(float value, float limit)
{
    return fmaxf(-limit, fminf(value, limit));
}

static float quaternion_norm(vega_quat q)
{
    return sqrtf(q.w*q.w + q.x*q.x + q.y*q.y + q.z*q.z);
}

void vega_attitude_init(vega_attitude *state)
{
    *state = (vega_attitude){.orientation = {1.0f, 0.0f, 0.0f, 0.0f}};
}

vega_status vega_attitude_update(vega_attitude *state, const vega_imu *imu)
{
    state->gravity_aided = false;
    if (!imu->valid || !finite_vec(imu->accel) || !finite_vec(imu->gyro)) {
        state->has_time = false;
        return VEGA_INVALID_IMU;
    }

    const vega_quat q = state->orientation;
    const float norm = quaternion_norm(q);
    if (!isfinite(norm) || fabsf(norm - 1.0f) > 0.01f || !finite_vec(state->bias)) {
        vega_attitude_init(state);
        return VEGA_INVALID_STATE;
    }

    /* Unsigned subtraction supports timestamp wrap. Backward timestamps give
       a large interval and are handled like other clock discontinuities. */
    const uint32_t elapsed = imu->timestamp_us - state->last_us;
    const bool has_time = state->has_time;
    state->last_us = imu->timestamp_us;
    state->has_time = true;
    if (!has_time) {
        return VEGA_WAITING;
    }
    if (elapsed == 0U || elapsed > max_step_us) {
        return VEGA_BAD_TIMING;
    }

    const float dt = (float)elapsed * 1.0e-6f;
    const float a = sqrtf(imu->accel.x*imu->accel.x +
                          imu->accel.y*imu->accel.y +
                          imu->accel.z*imu->accel.z);
    vega_vec3 correction = {0};
    vega_vec3 bias = state->bias;
    /* Gate the gravity reference outside a provisional ±15% magnitude band. */
    if (fabsf(a - gravity_mps2) <= 0.15f * gravity_mps2) {
        const vega_vec3 measured = {-imu->accel.x/a, -imu->accel.y/a, -imu->accel.z/a};
        const vega_vec3 predicted = {2.0f*(q.x*q.z - q.w*q.y),
                                     2.0f*(q.y*q.z + q.w*q.x),
                                     1.0f - 2.0f*(q.x*q.x + q.y*q.y)};
        correction = cross(measured, predicted);
        bias.x = clamp(bias.x - integral_gain * correction.x * dt, bias_limit_rad_s);
        bias.y = clamp(bias.y - integral_gain * correction.y * dt, bias_limit_rad_s);
        bias.z = clamp(bias.z - integral_gain * correction.z * dt, bias_limit_rad_s);
        state->gravity_aided = true;
    }

    const float x = imu->gyro.x - bias.x + proportional_gain * correction.x;
    const float y = imu->gyro.y - bias.y + proportional_gain * correction.y;
    const float z = imu->gyro.z - bias.z + proportional_gain * correction.z;
    const float half_dt = 0.5f * dt;
    const vega_quat next = {q.w + half_dt*(-q.x*x - q.y*y - q.z*z),
                           q.x + half_dt*( q.w*x + q.y*z - q.z*y),
                           q.y + half_dt*( q.w*y - q.x*z + q.z*x),
                           q.z + half_dt*( q.w*z + q.x*y - q.y*x)};
    const float next_norm = quaternion_norm(next);
    if (!isfinite(next_norm) || next_norm <= 0.0f) {
        vega_attitude_init(state);
        return VEGA_INVALID_STATE;
    }
    state->orientation = (vega_quat){next.w/next_norm, next.x/next_norm,
                                    next.y/next_norm, next.z/next_norm};
    state->bias = bias;
    return VEGA_OK;
}

vega_vec3 vega_attitude_euler(vega_quat q)
{
    return (vega_vec3){
        atan2f(2.0f*(q.w*q.x + q.y*q.z), 1.0f - 2.0f*(q.x*q.x + q.y*q.y)),
        asinf(clamp(2.0f*(q.w*q.y - q.z*q.x), 1.0f)),
        atan2f(2.0f*(q.w*q.z + q.x*q.y), 1.0f - 2.0f*(q.y*q.y + q.z*q.z))
    };
}
