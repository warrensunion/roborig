# Newcomer Pushmi

My little rear-wheel-drive bot. It drives forward and looks ahead with the sonar.

## Stuff I'm using
- 1x Arduino Uno
- 1x TB6612FNG motor driver
- 2x TT gear motor
- 2x 63mm wheel
- 1x two wheel chassis plate
- 1x ball caster
- 1x 4xAA battery holder
- 1x HC-SR04

## Where things go
- The motors hang under the plate at the BACK, one each side, wheels on the outside.
- Ball caster goes under the plate at the FRONT, in the middle.
- Battery pack on top, in the middle of the plate, turned sideways (long side across the robot).
- Arduino on top at the back, behind the battery, USB socket pointing backwards.
- Motor driver on top on the left side, next to the Arduino.
- HC-SR04 on the front edge looking forward, shifted 20 mm to the left of centre.

## Wiring
Power:
- battery + to driver VM
- battery + to Arduino VIN
- battery - to Arduino GND
- driver GND to Arduino GND
- driver VCC to Arduino 5V

Driver control:
- D3 -> PWMA
- D7 -> AIN1
- D8 -> AIN2
- D10 -> PWMB
- D12 -> BIN1
- D13 -> BIN2
- D4 -> STBY

Motors:
- left motor red to AO1, black to AO2
- right motor red to BO2, black to BO1   (swapped on purpose, it's mirrored)

Sonar:
- VCC to 5V
- GND to GND
- TRIG to A0
- ECHO to A1
