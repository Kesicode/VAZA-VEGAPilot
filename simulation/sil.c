#include "attitude.h"
#include <inttypes.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#define STEP_US 4000U
#define SAMPLES_PER_FRAME 25U
#define GRAVITY 9.80665f

static vega_imu simulated_imu(uint32_t time_us, bool motion)
{
    const float seconds = (float)(time_us % 20000000U) * 1.0e-6f;
    const float phase = seconds * (6.28318530718f / 20.0f);
    const float roll = motion ? 0.40f * sinf(phase) : 0.0f;
    const float pitch = motion ? 0.24f * (1.0f - cosf(phase)) : 0.0f;
    const float roll_rate = motion ? 0.40f * (6.28318530718f/20.0f) * cosf(phase) : 0.0f;
    const float pitch_rate = motion ? 0.24f * (6.28318530718f/20.0f) * sinf(phase) : 0.0f;
    return (vega_imu){
        .timestamp_us = time_us,
        .accel = {GRAVITY*sinf(pitch), -GRAVITY*sinf(roll)*cosf(pitch),
                  -GRAVITY*cosf(roll)*cosf(pitch)},
        .gyro = {roll_rate, pitch_rate*cosf(roll), -pitch_rate*sinf(roll)},
        .valid = true
    };
}

static int emit_frame(uint32_t seq, vega_imu imu, vega_attitude estimator, vega_status status)
{
    const vega_quat q = estimator.orientation;
    const vega_vec3 angles = vega_attitude_euler(q);
    const int count = printf(
        "{\"version\":1,\"device\":\"VEGAPILOT SIL\",\"seq\":%" PRIu32
        ",\"timestamp_us\":%" PRIu32 ",\"imu_valid\":%s,\"attitude_valid\":%s,"
        "\"gravity_aided\":%s,\"heading_valid\":false,\"estimator_status\":%d,"
        "\"accel_mps2\":[%.8g,%.8g,%.8g],\"gyro_rad_s\":[%.8g,%.8g,%.8g],"
        "\"attitude_rad\":[%.8g,%.8g,%.8g],\"quaternion\":[%.8g,%.8g,%.8g,%.8g]}\n",
        seq, imu.timestamp_us, imu.valid ? "true" : "false",
        status == VEGA_OK ? "true" : "false", estimator.gravity_aided ? "true" : "false",
        (int)status, (double)imu.accel.x, (double)imu.accel.y, (double)imu.accel.z,
        (double)imu.gyro.x, (double)imu.gyro.y, (double)imu.gyro.z,
        (double)angles.x, (double)angles.y, (double)angles.z,
        (double)q.w, (double)q.x, (double)q.y, (double)q.z);
    return count < 0 ? EOF : fflush(stdout);
}

int main(int argc, char **argv)
{
    if (argc != 2 || (strcmp(argv[1], "level") != 0 && strcmp(argv[1], "tilt") != 0)) {
        fputs("Usage: vega_sil level|tilt\n", stderr);
        return 2;
    }

    const bool motion = strcmp(argv[1], "tilt") == 0;
    vega_attitude estimator;
    vega_attitude_init(&estimator);
    uint32_t seq = 0U;
    uint32_t time_us = 0U;
    /* One byte from the host advances 100 ms of deterministic simulation. */
    while (getchar() != EOF) {
        vega_imu imu;
        vega_status status;
        for (unsigned i = 0U; i < SAMPLES_PER_FRAME; ++i) {
            imu = simulated_imu(time_us, motion);
            status = vega_attitude_update(&estimator, &imu);
            time_us += STEP_US;
        }
        if (emit_frame(seq++, imu, estimator, status) == EOF) {
            return 1;
        }
    }
    return 0;
}
