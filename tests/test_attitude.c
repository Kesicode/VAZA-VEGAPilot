#include "attitude.h"
#include <math.h>
#include <stdio.h>

#define CHECK(expression) do { if (!(expression)) { \
    fprintf(stderr, "Line %d: %s\n", __LINE__, #expression); return 1; \
} } while (0)
#define G 9.80665f

int main(void)
{
    vega_attitude state;
    vega_attitude_init(&state);
    vega_imu sample = {.accel = {0.0f, 0.0f, -G}, .valid = true};
    CHECK(vega_attitude_update(&state, &sample) == VEGA_WAITING);
    sample.timestamp_us += 4000U;
    CHECK(vega_attitude_update(&state, &sample) == VEGA_OK);
    CHECK(state.gravity_aided && state.orientation.w == 1.0f);

    /* Converge on held roll/pitch with a small roll-axis bias and seeded noise. */
    const float roll = 0.32f;
    const float pitch = -0.21f;
    uint32_t seed = 19U;
    for (unsigned i = 0U; i < 7500U; ++i) {
        seed = seed * 1664525U + 1013904223U;
        const float noise = (float)(seed >> 24) * 0.0002f - 0.0255f;
        sample.accel = (vega_vec3){G*sinf(pitch) + noise,
            -G*sinf(roll)*cosf(pitch), -G*cosf(roll)*cosf(pitch)};
        sample.gyro.x = 0.03f + noise;
        sample.timestamp_us += 4000U;
        CHECK(vega_attitude_update(&state, &sample) == VEGA_OK);
    }
    vega_vec3 angles = vega_attitude_euler(state.orientation);
    CHECK(fabsf(angles.x - roll) < 0.015f);
    CHECK(fabsf(angles.y - pitch) < 0.015f);
    CHECK(state.bias.x > 0.01f && state.bias.x < 0.05f);

    sample.gyro.x = NAN;
    CHECK(vega_attitude_update(&state, &sample) == VEGA_INVALID_IMU);
    sample.gyro.x = 0.0f;
    CHECK(vega_attitude_update(&state, &sample) == VEGA_WAITING);
    CHECK(vega_attitude_update(&state, &sample) == VEGA_BAD_TIMING);
    sample.timestamp_us -= 4000U;
    CHECK(vega_attitude_update(&state, &sample) == VEGA_BAD_TIMING);
    sample.timestamp_us += 40000U;
    CHECK(vega_attitude_update(&state, &sample) == VEGA_BAD_TIMING);
    sample.timestamp_us += 4000U;
    CHECK(vega_attitude_update(&state, &sample) == VEGA_OK);
    state.orientation.w = NAN;
    CHECK(vega_attitude_update(&state, &sample) == VEGA_INVALID_STATE);

    vega_attitude_init(&state);
    sample.timestamp_us = UINT32_MAX - 3999U;
    sample.accel = (vega_vec3){0};
    sample.gyro = (vega_vec3){0.0f, 0.0f, 1.0f};
    CHECK(vega_attitude_update(&state, &sample) == VEGA_WAITING);
    for (unsigned i = 0; i < 250U; ++i) {
        sample.timestamp_us += 4000U;
        CHECK(vega_attitude_update(&state, &sample) == VEGA_OK);
    }
    CHECK(!state.gravity_aided);
    angles = vega_attitude_euler(state.orientation);
    CHECK(fabsf(angles.z - 1.0f) < 0.0001f);
    return 0;
}
