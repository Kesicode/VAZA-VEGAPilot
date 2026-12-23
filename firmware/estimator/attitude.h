#ifndef VEGA_ATTITUDE_H
#define VEGA_ATTITUDE_H

#include <stdbool.h>
#include <stdint.h>

typedef struct {
    float x;
    float y;
    float z;
} vega_vec3;

typedef struct {
    float w;
    float x;
    float y;
    float z;
} vega_quat;

/* FRD specific force (m/s²) and gyroscope rates (rad/s). */
typedef struct {
    uint32_t timestamp_us;
    vega_vec3 accel;
    vega_vec3 gyro;
    bool valid;
} vega_imu;

typedef enum {
    VEGA_OK,
    VEGA_WAITING,
    VEGA_INVALID_IMU,
    VEGA_BAD_TIMING,
    VEGA_INVALID_STATE
} vega_status;

typedef struct {
    vega_quat orientation; /* Scalar-first, body FRD to world NED. */
    vega_vec3 bias;        /* Estimated gyroscope bias, rad/s. */
    uint32_t last_us;
    bool has_time;
    bool gravity_aided;
} vega_attitude;

void vega_attitude_init(vega_attitude *state);
vega_status vega_attitude_update(vega_attitude *state, const vega_imu *imu);
vega_vec3 vega_attitude_euler(vega_quat orientation);

#endif
