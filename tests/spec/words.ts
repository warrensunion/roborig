import { readFileSync } from 'node:fs'
import { assemble } from '../../src/core/assembly.ts'
import { RobotFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'

export const ORIGINAL = RobotFile.parse(JSON.parse(readFileSync('examples/wall-stopper/robot.json', 'utf8')))

/** Everything that makes a robot what it is, with the names of its parts left out. */
export function shape(robot: RobotFile) {
  const assembly = assemble(robot, LIBRARY)
  const kind = (ref: string) => {
    const m = robot.mounts.find((x) => x.port.startsWith(`${ref}.`))
    return `${robot.parts[ref]!.part}${m ? ` on ${m.to.slice(m.to.indexOf('.'))}` : ''}`
  }
  const pin = (ref: string) => `${kind(ref.slice(0, ref.indexOf('.')))}${ref.slice(ref.indexOf('.'))}`
  return {
    parts: Object.keys(robot.parts).map(kind).sort(),
    mounts: robot.mounts.map((m) => JSON.stringify([pin(m.port), pin(m.to), m.offset, m.turn])).sort(),
    nets: assembly.nets.filter((n) => n.pins.length > 1).map((n) => n.pins.map(pin).sort().join(' = ')).sort(),
  }
}

// The wall stopper as someone might write it down, for the tests to change bits of.
export const WALL_STOPPER = `# My wall stopper

## Parts
chassis      Two-wheel chassis plate
left motor   TT gear motor, 1:48
right motor  TT gear motor, 1:48
left wheel   63 mm wheel
right wheel  63 mm wheel
caster       Ball caster
battery      2 x 18650
uno          Arduino Uno R3
driver       TB6612FNG
sensor       HC-SR04

## Where things go
left motor   chassis, motor left
right motor  chassis, motor right
left wheel   left motor, left shaft
right wheel  right motor, right shaft
caster       under the chassis, 70 mm back
battery      under the chassis, 5 mm back
uno          chassis deck, 35 mm back
driver       chassis deck, 35 mm forward, turned 180
sensor       chassis front

## Wiring
battery +       uno VIN
battery -       uno GND
battery +       driver VM
battery -       driver GND
uno 5V          driver VCC
uno D5          driver PWMA
uno D4          driver AIN1
uno D2          driver AIN2
uno D6          driver PWMB
uno D7          driver BIN1
uno D8          driver BIN2
uno D9          driver STBY
driver AO1      left motor +
driver AO2      left motor -
driver BO1      right motor +
driver BO2      right motor -
uno 5V          sensor VCC
uno GND         sensor GND
uno 12          sensor TRIG
uno 11          sensor ECHO

## Test
Stop before the wall
`
