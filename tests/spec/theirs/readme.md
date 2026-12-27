# Bumper-Shy 🚗🧱

A tiny two-wheeled robot that drives at a wall and **stops before it hits it**. It's built on the chassis from a cheap 2WD car kit, with an Arduino Uno doing the thinking.

## Bill of materials

| Qty | Part | Notes |
|----:|------|-------|
| 1 | Clear acrylic chassis plate | from a cheap 2WD car kit |
| 2 | Yellow TT gearmotor, 1:48 | from the same kit |
| 2 | 63 mm wheel | from the kit |
| 2 | Motor bracket (left and right) | on the plate |
| 1 | Ball caster | rear support |
| 1 | 2 × 18650 battery holder (cells in **series**) | plus two 18650 cells |
| 1 | Arduino Uno R3 | |
| 1 | SparkFun TB6612FNG motor driver breakout | |
| 1 | HC-SR04 ultrasonic sensor | |

## Putting it together

All distances are along the car's centre line, measured from the **middle of the plate**. "Ahead" means towards the front.

**Sides**
- Bolt one TT motor to the left bracket and one to the right bracket.
- Push a 63 mm wheel onto each motor, on the shaft that sticks out *away* from the body.

**Underneath**
- Ball caster: on the centre line, **70 mm behind** the middle. It holds up the back end.
- Battery holder: on the centre line, **5 mm behind** the middle.

**On top**
- Arduino Uno R3: on the centre line, **35 mm behind** the middle.
- TB6612FNG breakout: on the centre line, **35 mm ahead** of the middle. Mount it **back to front** (rotated 180°) so its motor pins face the motors.
- HC-SR04: on the front edge of the plate, in the spot made for a sensor, looking straight ahead.

## Wiring

### Power

```
Battery +  ──┬── Uno VIN
             └── Driver VM

Battery −  ──┬── Uno GND
             └── Driver GND

Uno 5V     ──┬── Driver VCC
             └── HC-SR04 VCC

HC-SR04 GND ──── Uno GND
```

### Signals

| Uno pin | Goes to |
|:-------:|---------|
| D5 | Driver `PWMA` |
| D4 | Driver `AIN1` |
| D2 | Driver `AIN2` |
| D6 | Driver `PWMB` |
| D7 | Driver `BIN1` |
| D8 | Driver `BIN2` |
| D9 | Driver `STBY` |
| D12 | HC-SR04 `TRIG` |
| D11 | HC-SR04 `ECHO` |

### Motors

- **Left motor:** `AO1` → motor **+**, `AO2` → motor **−**
- **Right motor:** `BO1` → motor **+**, `BO2` → motor **−**

## Is it working?

The test is simple: point it at a wall and let it go. It passes if it stops before it reaches the wall.
