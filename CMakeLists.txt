cmake_minimum_required(VERSION 3.20)
project(vegapilot VERSION 0.1.0 LANGUAGES C)

set(CMAKE_C_STANDARD 99)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)
set(VEGAPILOT_TARGET SIM CACHE STRING "VEGAPILOT platform")
set_property(CACHE VEGAPILOT_TARGET PROPERTY STRINGS SIM ARIES_V3)

if(NOT VEGAPILOT_TARGET STREQUAL "SIM")
    message(FATAL_ERROR "Only SIM is available. ARIES_V3 requires a verified BSP and target HAL.")
endif()

if(MSVC)
    add_compile_options(/W4 /WX)
else()
    add_compile_options(-Wall -Wextra -Wpedantic -Werror -Wshadow -Wconversion)
endif()

add_library(vega_estimator STATIC firmware/estimator/attitude.c)
target_include_directories(vega_estimator PUBLIC firmware/estimator)
if(NOT MSVC)
    target_link_libraries(vega_estimator PUBLIC m)
endif()

add_executable(vega_sil simulation/sil.c)
target_link_libraries(vega_sil PRIVATE vega_estimator)

enable_testing()
add_executable(test_attitude tests/test_attitude.c)
target_link_libraries(test_attitude PRIVATE vega_estimator)
add_test(NAME attitude COMMAND test_attitude)
