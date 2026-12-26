# What's on the bench

A small two-wheeled robot that drives at a wall and stops before it hits. These are the notes of the person who built it.

The body is the clear acrylic plate from a cheap 2WD car kit. The two yellow gearbox motors from the same kit (TT motors, 1:48) are bolted to the brackets on its left and right. Each has one of the kit's 63 mm wheels pushed on the shaft that sticks out away from the body. A ball caster holds up the back end. It's under the plate, on the centre line, 70 mm behind the middle. The battery is also underneath, on the centre line, 5 mm behind the middle: a holder with two 18650 cells in series.

On top, on the centre line, there's an Arduino Uno R3, 35 mm behind the middle. In front of it, 35 mm ahead of the middle, is a TB6612FNG breakout from SparkFun, put on back to front (turned half way round) so its motor pins face the motors. An HC-SR04 is on the front edge of the plate, in the place made for a sensor, looking ahead.

Power: the battery's plus goes to VIN on the Uno and to VM on the driver. Its minus goes to ground on both. The Uno's 5V pin feeds VCC on the driver and VCC on the sensor. The sensor's ground goes to the Uno.

Signals from the Uno: 5 is PWMA, 4 is AIN1, 2 is AIN2, 6 is PWMB, 7 is BIN1, 8 is BIN2, 9 is STBY. 12 is the sensor's trigger and 11 is its echo.

The driver's A outputs go to the left motor: AO1 to its plus, AO2 to its minus. The B outputs go to the right motor the same way.

The test it has to pass is the one where it stops before the wall.
