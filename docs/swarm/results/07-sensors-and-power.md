# 07 Sensors and power: results

December 30, 2026. **A rover follows black tape with real-world parts: an L298N, two motors with encoders and two line sensors, wired to an
emulated Uno.** The wiring check catches 77 planted mistakes and says nothing about the example robots.

## Try it

`npm run dev`, open **Line follower** and press Run. Without the browser: `node scripts/run.ts examples/line-follower --serial`.

To work parts by hand, add a push button or a potentiometer in **Build** and wire it up. **By hand** appears above Run, and works while the
robot runs. LEDs glow as brightly as the current through them.

Tests: `npx vitest run tests/parts tests/line-follower-a.test.ts tests/line-follower-b.test.ts`.

## Parts, compared with their datasheets or a sum by hand

| Part | What was compared |
|---|---|
| L298N board | Truth table; 2.55 V lost at 1 A and 3.7 V at 2 A; its own 5 V |
| DRV8833 carrier | Truth table; 1.38 A from a stalled TT motor at 6 V; sleep |
| TT motor with encoder | 140 rpm at 4.5 V; 144 pulses a turn of the wheel on each wire |
| Line sensor | White, black, distance, and an edge about 2 mm wide |
| Potentiometer, button | Middle and ends; shut at 135 g and not at 40 g; bounces for up to 5 ms |
| Load cell and HX711 | 429,497 counts a kilogram; ten readings a second; 50 nV of noise |
| LED, resistors, buzzer | 14 mA from 5 V through 220 Ω; a quarter watt; 30 mA at 5 V |
| 2S LiPo, AA cells | 0.4 V lost at 10 A; an hour at 1 A; AA voltage follows a curve TI measured |

**The 211 rpm in RESEARCH.md needs 7.8 V.** It left out what the L298 keeps for itself. On a plain 6 V it's about 131 rpm, still more than a TB6612's 110.

## Numbers

- **Line follower:** all 14 points of a 3.32 m loop in 21.2 to 21.6 s, on 8 of 8 layouts, with the middle of its sensors at most 7.2 mm from
  the middle of the tape. With its two sensors swapped, or its encoders ignored, it fails.
- **Circuit solver:** 0.0447 ms for each simulated millisecond, against 0.0460 before this job, on the wall stopper. The computer was fully busy with
  other projects, so read that as "no slower". Looking up pins once took 4 to 5% off that. Remembering solved circuits didn't help, so it isn't there.
- **Whole simulation:** the wall stopper runs at 2.9 times real time with the CPU 80 to 98% busy, and 3.1 for each second of CPU it got.

## What the reviews changed

Agents that didn't write the code tried to break it, and found real faults, now fixed and tested. The worst:

- **The encoder counted double.** Its datasheet is unclear, and people who measured one got half our figure.
- **The wiring check missed most dead robots:** a driver left asleep, no battery at all, a sensor's plug shifted along by one pin. Some of its advice made things
  worse, such as joining the ground of a backwards part, which shorts the board. The second reviewer tried about 160 robots of their own, and
  followed the advice where it looked doubtful. Those robots have been run again since the fixes, along with 6,000 randomly wired ones to look for crashes.
  Nobody else has reviewed the last fixes.
- **"LED with 220 ohm resistor" in a build spec** became a resistor, and the LED vanished without a word.
- An empty battery kept driving, and LEDs on pulsed power never burned out.

## What it doesn't do

- DRV8833: no current limit, no fault pin. L298N: the 5 V jumper is always on.
- Line sensor: sunlight and lamps don't disturb it, and shade comes from the drawn colour, not from infrared.
- Load cell: no drift, no creep, and a straight line where a real one bends a little.
- The buzzer shows when it sounds, but you can't hear it.
- **Read by eye off a printed graph,** so good to a few percent: the AA curve, the line sensor's distance and edge curves, and the LED's voltage. Below
  about 4 mA the LED's is a guess.
- **Estimates, marked as such where they're written down:** how long a button's rubber takes to give, the DRV8833's pull-up on its sleep pin, and an empty battery's resistance.
- The check looks at wires, not at the sketch, so a pin wired right and used wrong gets past it. It doesn't add up what a battery can give, or notice a
  load cell with its pairs swapped. It doesn't mind a motor driver with only one direction pin wired, because that's a fair way to drive one way.
