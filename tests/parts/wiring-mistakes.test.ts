// Plants one mistake at a time on a robot that's wired right, and expects that one mistake to be named.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { checkWiring } from '../../src/circuits/check.ts'
import { assemble } from '../../src/core/assembly.ts'
import { RobotFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'

type Wires = [string, string][]
interface Rig { parts: Record<string, string>; wires: Wires }
const check = ({ parts, wires }: Rig) => checkWiring(assemble(RobotFile.parse({
  format: 'roborig.robot/1', name: 'Bench', root: 'chassis', parts: Object.fromEntries(Object.entries({ chassis: 'chassis-2wd', ...parts }).map(([id, part]) => [id, { part }])),
  // Where things sit doesn't matter to their wires.
  mounts: Object.entries(parts).map(([id, part]) => (part.startsWith('tt-motor') ? { port: `${id}.top`, to: 'chassis.motorLeft' } : part.startsWith('servo') ? { port: `${id}.${LIBRARY.get(part)!.ports[0]!.id}`, to: 'chassis.deck' } : { port: `${id}.base`, to: 'chassis.deck' })),
  wires: wires.map(([from, to]) => ({ from, to })),
}), new Map([...LIBRARY].map(([id, part]) => [id, { ...part, ports: part.ports.map((p) => ({ ...p, kind: 'any' })) }]))))
const says = (rig: Rig) => check(rig).map((p) => p.message)

const power: Rig = { parts: { battery: 'battery-2s-18650', uno: 'uno-r3' }, wires: [['battery.+', 'uno.VIN'], ['battery.-', 'uno.GND']] }
const plus = (rig: Rig, parts: Rig['parts'], wires: Wires): Rig => ({ parts: { ...rig.parts, ...parts }, wires: [...rig.wires, ...wires] })
const swap = (rig: Rig, from: [string, string], to: [string, string] | null): Rig => {
  const left = rig.wires.filter(([a, b]) => a !== from[0] || b !== from[1])
  if (left.length === rig.wires.length) throw new Error(`No wire from ${from.join(' to ')}`)
  return { ...rig, wires: [...left, ...(to ? [to] : [])] }
}

const L298N = plus(power, { driver: 'l298n', left: 'tt-motor', right: 'tt-motor' }, [['battery.+', 'driver.12V'], ['battery.-', 'driver.GND'], ['uno.D5', 'driver.ENA'], ['uno.D7', 'driver.IN1'], ['uno.D8', 'driver.IN2'], ['driver.OUT1', 'left.M+'], ['driver.OUT2', 'left.M-'], ['driver.OUT3', 'right.M+'], ['driver.OUT4', 'right.M-']])
const DRV8833 = plus(power, { driver: 'drv8833', left: 'tt-motor' }, [['battery.+', 'driver.VIN'], ['battery.-', 'driver.GND'], ['uno.D5', 'driver.AIN1'], ['uno.D6', 'driver.AIN2'], ['driver.AOUT1', 'left.M+'], ['driver.AOUT2', 'left.M-']])
const LIGHT = plus(power, { led: 'led-red-5mm', r: 'resistor-220' }, [['uno.D13', 'r.1'], ['r.2', 'led.A'], ['led.K', 'uno.GND2']])
const BUTTON = plus(power, { button: 'button-6mm' }, [['button.1', 'uno.D2'], ['button.3', 'uno.GND2']])
const LINE = plus(power, { eye: 'line-sensor' }, [['uno.5V', 'eye.VCC'], ['uno.GND2', 'eye.GND'], ['eye.AOUT', 'uno.A0'], ['eye.DOUT', 'uno.D4']])
const KNOB = plus(power, { knob: 'potentiometer-10k' }, [['uno.5V', 'knob.3'], ['uno.GND2', 'knob.1'], ['knob.2', 'uno.A1']])
const SCALE = plus(power, { cell: 'load-cell-5kg', amp: 'hx711' }, [['uno.5V', 'amp.VCC'], ['uno.GND2', 'amp.GND'], ['amp.DT', 'uno.D4'], ['uno.D5', 'amp.SCK'], ['amp.E+', 'cell.E+'], ['amp.E-', 'cell.E-'], ['cell.S+', 'amp.A+'], ['cell.S-', 'amp.A-']])
const ENCODER = plus(L298N, { left: 'tt-motor-encoder' }, [['uno.5V', 'left.VCC'], ['uno.GND3', 'left.GND'], ['left.H1', 'uno.D2'], ['left.H2', 'uno.D3']])
const SERVO = plus(power, { servo: 'servo-sg90' }, [['uno.5V', 'servo.V+'], ['uno.GND2', 'servo.GND'], ['uno.D9', 'servo.SIG']])
const BUZZER = plus(power, { buzzer: 'buzzer-5v' }, [['uno.D6', 'buzzer.+'], ['uno.GND2', 'buzzer.-']])

it('says nothing about robots that are wired right', () => {
  for (const id of ['wall-stopper', 'line-follower', 'brown-out', 'pick-up-wood', 'pick-up-can']) expect([id, checkWiring(assemble(RobotFile.parse(JSON.parse(readFileSync(`examples/${id}/robot.json`, 'utf8'))), LIBRARY))]).toEqual([id, []])
  for (const [name, rig] of Object.entries({ L298N, DRV8833, LIGHT, BUTTON, LINE, KNOB, SCALE, ENCODER, SERVO, BUZZER })) expect([name, says(rig)]).toEqual([name, []])
})
it('says nothing about other good ways of doing it', () => {
  // An LED that a pin switches on by going low, a button with its own resistor to ground, an Uno run from the driver's 5 V, a board run from a LiPo.
  expect(says(plus(power, { led: 'led-red-5mm', r: 'resistor-1k' }, [['uno.5V', 'r.1'], ['r.2', 'led.A'], ['led.K', 'uno.D13']]))).toEqual([])
  expect(says(plus(power, { button: 'button-6mm', r: 'resistor-10k' }, [['button.1', 'uno.D2'], ['button.3', 'uno.5V'], ['r.1', 'uno.D2'], ['r.2', 'uno.GND2']]))).toEqual([])
  expect(says(swap(plus(L298N, {}, [['driver.5V', 'uno.5V']]), ['battery.+', 'uno.VIN'], null))).toEqual([])
  expect(says({ ...L298N, parts: { ...L298N.parts, battery: 'battery-2s-lipo' } })).toEqual([])
  // Counting one of an encoder's two outputs is enough for speed, and none are needed to drive.
  expect(says(swap(ENCODER, ['left.H2', 'uno.D3'], null))).toEqual([])
})

const MISTAKES: [string, Rig, string][] = [
  ['a driver with no ground to the board', swap(L298N, ['battery.-', 'driver.GND'], ['left.M-', 'driver.GND']), 'share no ground'],
  ['no power to a driver', swap(L298N, ['battery.+', 'driver.12V'], null), 'The L298N motor driver board has nothing on 12V, so it can’t work.'],
  ['no power to a driver that calls it VIN', swap(DRV8833, ['battery.+', 'driver.VIN'], null), 'The DRV8833 motor driver has nothing on VIN, so it can’t work.'],
  ['a battery on a 5 V sensor', swap(LINE, ['uno.5V', 'eye.VCC'], ['battery.+', 'eye.VCC']), 'The Infrared line sensor would get 8.0 V on VCC, which takes 5.3 V at most.'],
  ['a driver’s outputs joined', plus(DRV8833, {}, [['driver.AOUT1', 'driver.AOUT2']]), 'AOUT1 and AOUT2 are joined on the DRV8833 motor driver, so it would short itself as soon as it drives. A motor goes between them.'],
  ['an L298N’s outputs joined', plus(L298N, {}, [['driver.OUT3', 'driver.OUT4']]), 'OUT3 and OUT4 are joined on the L298N motor driver board, so it would short itself as soon as it drives. A motor goes between them.'],
  ['an LED with no resistor', { ...LIGHT, wires: [...power.wires, ['uno.D13', 'led.A'], ['led.K', 'uno.GND2']] }, 'The Red LED has no resistor, so it would burn out. Put one of 220 Ω between D13 and its A.'],
  ['an LED the wrong way round', swap(swap(LIGHT, ['r.2', 'led.A'], ['r.2', 'led.K']), ['led.K', 'uno.GND2'], ['led.A', 'uno.GND2']), 'The Red LED is the wrong way round, so it never lights. Swap A and K.'],
  ['a motor with one lead', swap(ENCODER, ['driver.OUT2', 'left.M-'], null), 'The TT gear motor with encoder has nothing on M-, so it can’t turn.'],
  ['an encoder with no power', swap(ENCODER, ['uno.5V', 'left.VCC'], null), 'The TT gear motor with encoder has nothing on VCC, so its encoder can’t work.'],
  ['half an LED', swap(LIGHT, ['led.K', 'uno.GND2'], null), 'The Red LED has nothing on K, so nothing flows through it.'],
  ['a motor on a pin of the board', plus(power, { left: 'tt-motor' }, [['uno.D9', 'left.M+'], ['uno.GND2', 'left.M-']]), 'The TT gear motor is straight on D9, which gives 0.04 A at most. It takes 1.5 A to start, so it needs a motor driver.'],
  ['two buzzers on one pin', plus(BUZZER, { second: 'buzzer-5v' }, [['uno.D6', 'second.+'], ['uno.GND2', 'second.-']]), 'What’s on D6 takes 0.06 A, and D6 gives 0.04 A at most. Use another pin for some of it.'],
  ['three servos on the board’s 5 V', plus(SERVO, { b: 'servo-sg90', c: 'servo-sg90' }, [['uno.5V', 'b.V+'], ['uno.GND2', 'b.GND'], ['uno.D10', 'b.SIG'], ['uno.5V', 'c.V+'], ['uno.GND2', 'c.GND'], ['uno.D11', 'c.SIG']]), 'The 3 motors on the Arduino Uno R3’s 5V can take 1.8 A when they start, and it gives 1.5 A at most. Give them a supply of their own, and join its ground to the board’s.'],
  ['a big servo on the board’s 5 V', plus(power, { servo: 'servo-mg996r' }, [['uno.5V', 'servo.V+'], ['uno.GND2', 'servo.GND'], ['uno.D9', 'servo.SIG']]), 'on the Arduino Uno R3’s 5V can take'],
  ['two motors on one side of a small driver', plus(DRV8833, { second: 'tt-motor' }, [['driver.AOUT1', 'second.M+'], ['driver.AOUT2', 'second.M-']]), 'The motors on AOUT1 and AOUT2 of the DRV8833 motor driver can take 4.0 A, and it gives 2 A at most. Use a stronger driver, or an output for each motor.'],
  ['a button that shorts the supply', swap(BUTTON, ['button.1', 'uno.D2'], ['button.1', 'uno.5V']), 'Pressing the Push button joins 5V to GND, which shorts it. Wire it between a pin and GND.'],
  ['a button that leaves its pin floating', swap(BUTTON, ['button.3', 'uno.GND2'], ['button.3', 'uno.5V']), 'Nothing holds D2 low while the Push button is up, so a real one reads at random. Wire the button to GND in place of 5V, and use INPUT_PULLUP.'],
  ['a voltage on a pin that only tells high from low', swap(LINE, ['eye.AOUT', 'uno.A0'], ['eye.AOUT', 'uno.D7']), 'AOUT on the Infrared line sensor gives a voltage, and D7 can only tell high from low. Move it to one of A0 to A5.'],
  ['a knob on a digital pin', swap(KNOB, ['knob.2', 'uno.A1'], ['knob.2', 'uno.D7']), '2 on the Potentiometer gives a voltage, and D7 can only tell high from low. Move it to one of A0 to A5.'],
  ['a load cell with no amplifier', plus(power, { cell: 'load-cell-5kg' }, [['uno.5V', 'cell.E+'], ['uno.GND2', 'cell.E-'], ['cell.S+', 'uno.A0'], ['cell.S-', 'uno.A1']]), 'The Load cell only gives a few thousandths of a volt, too little for the Arduino Uno R3 to read. It needs an HX711 in between.'],
  ['a load cell with a wire missing', swap(SCALE, ['cell.S-', 'amp.A-'], null), 'The Load cell has nothing on S-, so nothing flows through it.'],
  ['a speed wire on a pin with no PWM', swap(L298N, ['uno.D5', 'driver.ENA'], ['uno.D4', 'driver.ENA']), 'ENA on the L298N motor driver board sets the speed, and D4 can only be on or off. Move it to D3, D5, D6, D9, D10 or D11.'],
  ['a speed wire on a pin the Servo library takes over', plus(swap(L298N, ['uno.D5', 'driver.ENA'], ['uno.D10', 'driver.ENA']), { servo: 'servo-sg90' }, [['uno.5V', 'servo.V+'], ['uno.GND2', 'servo.GND'], ['uno.D3', 'servo.SIG']]), 'ENA on the L298N motor driver board sets the speed, and D10 can only be on or off while servos are in use. Move it to D3, D5, D6 or D11.'],
]
it.each(MISTAKES)('catches %s', (_, rig, message) => {
  const found = check(rig)
  expect(found.map((p) => p.message).join('\n')).toContain(message)
  // Said once, pointing at pins that exist.
  expect(new Set(found.map((p) => p.message)).size).toBe(found.length)
  for (const p of found) for (const pin of p.pins) expect(rig.parts).toHaveProperty(pin.slice(0, pin.indexOf('.')))
})
it('asks before running only what would do damage', () => {
  const severity = (name: string) => check(MISTAKES.find(([n]) => n === name)![1]).map((p) => p.severity)
  for (const harm of ['an LED with no resistor', 'a button that shorts the supply', 'a motor on a pin of the board', 'two buzzers on one pin', 'a battery on a 5 V sensor']) expect([harm, severity(harm)[0]]).toEqual([harm, 'fault'])
  for (const harmless of ['three servos on the board’s 5 V', 'an LED the wrong way round', 'a speed wire on a pin with no PWM', 'a knob on a digital pin', 'half an LED']) expect([harmless, severity(harmless)]).toEqual([harmless, ['warning']])
})
it('counts what a driver passes on from the board’s 5 V', () => {
  const both = plus(swap(DRV8833, ['battery.+', 'driver.VIN'], ['uno.5V', 'driver.VIN']), { right: 'tt-motor' }, [['driver.BOUT1', 'right.M+'], ['driver.BOUT2', 'right.M-']])
  expect(says(both).join('\n')).toContain('The 2 motors on the Arduino Uno R3’s 5V can take 2.5 A when they start, and it gives 1.5 A at most.')
})
