# Newcomer Pushmi Two

## Parts
| Name | Part |
|---|---|
| plate | two wheel chassis plate |
| uno | Arduino Uno |
| driver | TB6612FNG motor driver |
| left motor | TT gear motor |
| right motor | TT gear motor |
| left wheel | 63mm wheel |
| right wheel | 63mm wheel |
| caster | ball caster |
| battery | 4xAA battery holder |
| sonar | HC-SR04 |

## Where things go
| Part | Where |
|---|---|
| left motor | under the plate, left side, at the back |
| right motor | under the plate, right side, at the back |
| left wheel | left motor, outside shaft |
| right wheel | right motor, outside shaft |
| caster | under the plate, front, centre |
| battery | top of the plate, middle, turned 90 degrees |
| uno | top of the plate, at the back, USB facing backwards |
| driver | top of the plate, left side |
| sonar | front edge of the plate, facing forward, 20 mm left |

## Wiring
| From | To |
|---|---|
| battery + | driver VM |
| battery + | uno VIN |
| battery - | uno GND |
| driver GND | uno GND |
| driver VCC | uno 5V |
| uno D3 | driver PWMA |
| uno D7 | driver AIN1 |
| uno D8 | driver AIN2 |
| uno D10 | driver PWMB |
| uno D12 | driver BIN1 |
| uno D13 | driver BIN2 |
| uno D4 | driver STBY |
| left motor red | driver AO1 |
| left motor black | driver AO2 |
| right motor red | driver BO2 |
| right motor black | driver BO1 |
| sonar VCC | uno 5V |
| sonar GND | uno GND |
| sonar TRIG | uno A0 |
| sonar ECHO | uno A1 |
