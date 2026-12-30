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
  mounts: Object.entries(parts).map(([id, part]) => (part.startsWith('tt-motor') ? { port: `${id}.top`, to: 'chassis.motorLeft' } : /^(servo|hc-sr04)/.test(part) ? { port: `${id}.${LIBRARY.get(part)!.ports[0]!.id}`, to: 'chassis.deck' } : { port: `${id}.base`, to: 'chassis.deck' })),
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

const L298N = plus(power, { driver: 'l298n', left: 'tt-motor', right: 'tt-motor' }, [['battery.+', 'driver.12V'], ['battery.-', 'driver.GND'], ['uno.D5', 'driver.ENA'], ['uno.D7', 'driver.IN1'], ['uno.D8', 'driver.IN2'], ['uno.D6', 'driver.ENB'], ['uno.D12', 'driver.IN3'], ['uno.D13', 'driver.IN4'], ['driver.OUT1', 'left.M+'], ['driver.OUT2', 'left.M-'], ['driver.OUT3', 'right.M+'], ['driver.OUT4', 'right.M-']])
const DRV8833 = plus(power, { driver: 'drv8833', left: 'tt-motor' }, [['battery.+', 'driver.VIN'], ['battery.-', 'driver.GND'], ['uno.D5', 'driver.AIN1'], ['uno.D6', 'driver.AIN2'], ['driver.AOUT1', 'left.M+'], ['driver.AOUT2', 'left.M-']])
const LIGHT = plus(power, { led: 'led-red-5mm', r: 'resistor-220' }, [['uno.D13', 'r.1'], ['r.2', 'led.A'], ['led.K', 'uno.GND2']])
const BUTTON = plus(power, { button: 'button-6mm' }, [['button.1', 'uno.D2'], ['button.3', 'uno.GND2']])
const LINE = plus(power, { eye: 'line-sensor' }, [['uno.5V', 'eye.VCC'], ['uno.GND2', 'eye.GND'], ['eye.AOUT', 'uno.A0'], ['eye.DOUT', 'uno.D4']])
const KNOB = plus(power, { knob: 'potentiometer-10k' }, [['uno.5V', 'knob.3'], ['uno.GND2', 'knob.1'], ['knob.2', 'uno.A1']])
const SCALE = plus(power, { cell: 'load-cell-5kg', amp: 'hx711' }, [['uno.5V', 'amp.VCC'], ['uno.GND2', 'amp.GND'], ['amp.DT', 'uno.D4'], ['uno.D5', 'amp.SCK'], ['amp.E+', 'cell.E+'], ['amp.E-', 'cell.E-'], ['cell.S+', 'amp.A+'], ['cell.S-', 'amp.A-']])
const ENCODER = plus(L298N, { left: 'tt-motor-encoder' }, [['uno.5V', 'left.VCC'], ['uno.GND3', 'left.GND'], ['left.H1', 'uno.D2'], ['left.H2', 'uno.D3']])
const SERVO = plus(power, { servo: 'servo-sg90' }, [['uno.5V', 'servo.V+'], ['uno.GND2', 'servo.GND'], ['uno.D9', 'servo.SIG']])
const BUZZER = plus(power, { buzzer: 'buzzer-5v' }, [['uno.D6', 'buzzer.+'], ['uno.GND2', 'buzzer.-']])
const TB6612 = plus(power, { driver: 'tb6612fng', left: 'tt-motor' }, [['battery.+', 'driver.VM'], ['battery.-', 'driver.GND'], ['uno.5V', 'driver.VCC'], ['uno.5V', 'driver.STBY'], ['uno.D5', 'driver.PWMA'], ['uno.D7', 'driver.AIN1'], ['uno.D8', 'driver.AIN2'], ['driver.AO1', 'left.M+'], ['driver.AO2', 'left.M-']])
const SONAR = plus(power, { sonar: 'hc-sr04' }, [['uno.5V', 'sonar.VCC'], ['uno.GND2', 'sonar.GND'], ['uno.D12', 'sonar.TRIG'], ['sonar.ECHO', 'uno.D11']])
/** A second supply that shares no ground with the first. */
const APART = { apart: 'supply-5v-10a' }

it('says nothing about robots that are wired right', () => {
  for (const id of ['wall-stopper', 'line-follower', 'brown-out', 'pick-up-wood', 'pick-up-can']) expect([id, checkWiring(assemble(RobotFile.parse(JSON.parse(readFileSync(`examples/${id}/robot.json`, 'utf8'))), LIBRARY))]).toEqual([id, []])
  for (const [name, rig] of Object.entries({ L298N, DRV8833, LIGHT, BUTTON, LINE, KNOB, SCALE, ENCODER, SERVO, BUZZER, TB6612, SONAR })) expect([name, says(rig)]).toEqual([name, []])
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
it('says nothing about ways that look odd and work', () => {
  const quiet = (name: string, rig: Rig) => expect([name, says(rig)]).toEqual([name, []])
  quiet('the enable as an on and off switch, with the speed on IN1', swap(swap(L298N, ['uno.D5', 'driver.ENA'], ['uno.D8', 'driver.ENA']), ['uno.D8', 'driver.IN2'], ['uno.D9', 'driver.IN2']))
  quiet('an L298N with its jumpers on', swap(L298N, ['uno.D5', 'driver.ENA'], null))
  quiet('one input of a DRV8833, for one way only', swap(DRV8833, ['uno.D6', 'driver.AIN2'], null))
  quiet('a motor with an encoder nobody uses', { ...L298N, parts: { ...L298N.parts, left: 'tt-motor-encoder' } })
  quiet('a small servo on four new AA cells', { parts: { ...power.parts, cells: 'battery-4xaa', servo: 'servo-sg90' }, wires: [...power.wires, ['cells.+', 'servo.V+'], ['cells.-', 'servo.GND'], ['cells.-', 'uno.GND2'], ['uno.D9', 'servo.SIG']] })
  quiet('a battery watched through a divider', plus(power, { a: 'resistor-10k', b: 'resistor-10k' }, [['battery.+', 'a.1'], ['a.2', 'uno.A0'], ['b.1', 'uno.A0'], ['b.2', 'uno.GND2']]))
  quiet('a button that switches an LED by itself', plus(power, { button: 'button-6mm', led: 'led-red-5mm', r: 'resistor-220' }, [['uno.5V', 'button.1'], ['button.3', 'r.1'], ['r.2', 'led.A'], ['led.K', 'uno.GND2']]))
  quiet('two LEDs in a row on one resistor', plus(power, { a: 'led-red-5mm', b: 'led-red-5mm', r: 'resistor-220' }, [['uno.D13', 'r.1'], ['r.2', 'a.A'], ['a.K', 'b.A'], ['b.K', 'uno.GND2']]))
  quiet('an L298N’s 5 V for a sensor', plus(L298N, { eye: 'line-sensor' }, [['driver.5V', 'eye.VCC'], ['driver.GND', 'eye.GND'], ['eye.AOUT', 'uno.A0']]))
  quiet('one small servo on an L298N’s 5 V', plus(swap(L298N, ['battery.+', 'uno.VIN'], null), { servo: 'servo-sg90' }, [['driver.5V', 'uno.5V'], ['uno.5V', 'servo.V+'], ['uno.GND2', 'servo.GND'], ['uno.D3', 'servo.SIG']]))
  quiet('both halves of a DRV8833 on the same two motors', plus(DRV8833, { right: 'tt-motor' }, [['driver.AOUT1', 'driver.BOUT1'], ['driver.AOUT2', 'driver.BOUT2'], ['uno.D5', 'driver.BIN1'], ['uno.D6', 'driver.BIN2'], ['driver.AOUT1', 'right.M+'], ['driver.AOUT2', 'right.M-']]))
  quiet('a buzzer behind a resistor', plus(power, { buzzer: 'buzzer-5v', r: 'resistor-220' }, [['uno.D6', 'r.1'], ['r.2', 'buzzer.+'], ['buzzer.-', 'uno.GND2']]))
  quiet('a buzzer behind a button', plus(power, { buzzer: 'buzzer-5v', button: 'button-6mm' }, [['uno.5V', 'button.1'], ['button.3', 'buzzer.+'], ['buzzer.-', 'uno.GND2']]))
  quiet('a second board on the first one’s 5 V', plus(power, { other: 'uno-r3' }, [['uno.5V', 'other.5V'], ['uno.GND2', 'other.GND'], ['uno.D2', 'other.D3']]))
  quiet('a sensor powered from two pins', { ...SONAR, wires: [...power.wires, ['uno.D8', 'sonar.VCC'], ['uno.D9', 'sonar.TRIG'], ['uno.D10', 'sonar.ECHO'], ['uno.D11', 'sonar.GND']] })
  quiet('a sensor read and asked on one pin', swap(SONAR, ['sonar.ECHO', 'uno.D11'], ['sonar.ECHO', 'uno.D12']))
  quiet('a push button as the power switch', { parts: { ...power.parts, button: 'button-6mm' }, wires: [['battery.+', 'button.1'], ['button.3', 'uno.VIN'], ['battery.-', 'uno.GND']] })
  quiet('ground passed on through a button', plus(BUTTON, { b: 'button-6mm' }, [['button.4', 'b.1'], ['b.3', 'uno.D3']]))
  quiet('a knob from 5V to a pin that a resistor holds low', plus(power, { knob: 'potentiometer-10k', r: 'resistor-10k' }, [['uno.5V', 'knob.2'], ['knob.1', 'uno.A1'], ['r.1', 'uno.A1'], ['r.2', 'uno.GND2']]))
  quiet('5 V for an L298N that gets its own 5 V from the board', plus(power, { driver: 'l298n', left: 'tt-motor' }, [['uno.5V', 'driver.12V'], ['uno.5V', 'driver.5V'], ['uno.GND2', 'driver.GND'], ['uno.D7', 'driver.IN1'], ['uno.D8', 'driver.IN2'], ['driver.OUT1', 'left.M+'], ['driver.OUT2', 'left.M-']]))
  quiet('a knob as a plain resistance in a divider', plus(power, { knob: 'potentiometer-10k', r: 'resistor-10k' }, [['knob.1', 'uno.GND2'], ['knob.2', 'uno.A1'], ['r.1', 'uno.A1'], ['r.2', 'uno.5V']]))
})

const MISTAKES: [string, Rig, string][] = [
  ['a driver with no ground to the board', swap(L298N, ['battery.-', 'driver.GND'], ['left.M-', 'driver.GND']), 'share no ground'],
  ['no power to a driver', swap(L298N, ['battery.+', 'driver.12V'], null), 'The L298N motor driver board has nothing on 12V, so it can’t work.'],
  ['no power to a driver that calls it VIN', swap(DRV8833, ['battery.+', 'driver.VIN'], null), 'The DRV8833 motor driver has nothing on VIN, so it can’t work.'],
  ['a battery on a 5 V sensor', swap(LINE, ['uno.5V', 'eye.VCC'], ['battery.+', 'eye.VCC']), 'The Infrared line sensor would get 8.0 V on VCC, which takes 5.3 V at most. Wire it to 5V on the Arduino Uno R3 instead.'],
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
  ['two motors on one side of a small driver', plus(DRV8833, { second: 'tt-motor' }, [['driver.AOUT1', 'second.M+'], ['driver.AOUT2', 'second.M-']]), 'The motors on AOUT1 and AOUT2 of the DRV8833 motor driver can take 3.4 A, and it gives 2 A at most. Use a stronger driver, or an output for each motor.'],
  ['a button that shorts the supply', swap(BUTTON, ['button.1', 'uno.D2'], ['button.1', 'uno.5V']), 'Pressing the Push button joins 5V to GND, which shorts it. Wire it between a pin and GND.'],
  ['a button that leaves its pin floating', swap(BUTTON, ['button.3', 'uno.GND2'], ['button.3', 'uno.5V']), 'Nothing holds D2 low while the Push button is up, so a real one reads at random. Wire the button to GND in place of 5V, and use INPUT_PULLUP.'],
  ['a voltage on a pin that only tells high from low', swap(LINE, ['eye.AOUT', 'uno.A0'], ['eye.AOUT', 'uno.D7']), 'AOUT on the Infrared line sensor gives a voltage, and D7 can only tell high from low. Move it to one of A0 to A5.'],
  ['a knob on a digital pin', swap(KNOB, ['knob.2', 'uno.A1'], ['knob.2', 'uno.D7']), '2 on the Potentiometer gives a voltage, and D7 can only tell high from low. Move it to one of A0 to A5.'],
  ['a load cell with no amplifier', plus(power, { cell: 'load-cell-5kg' }, [['uno.5V', 'cell.E+'], ['uno.GND2', 'cell.E-'], ['cell.S+', 'uno.A0'], ['cell.S-', 'uno.A1']]), 'The Load cell only gives a few thousandths of a volt, too little for the Arduino Uno R3 to read. It needs an HX711 in between.'],
  ['a load cell with a wire missing', swap(SCALE, ['cell.S-', 'amp.A-'], null), 'The Load cell has nothing on S-, so nothing flows through it.'],
  ['a speed wire on a pin with no PWM', swap(L298N, ['uno.D5', 'driver.ENA'], ['uno.D4', 'driver.ENA']), 'ENA on the L298N motor driver board sets the speed, and D4 can only be on or off. Move it to D3, D5, D6, D9, D10 or D11.'],
  ['a speed wire on a pin the Servo library takes over', plus(swap(L298N, ['uno.D5', 'driver.ENA'], ['uno.D10', 'driver.ENA']), { servo: 'servo-sg90' }, [['uno.5V', 'servo.V+'], ['uno.GND2', 'servo.GND'], ['uno.D3', 'servo.SIG']]), 'ENA on the L298N motor driver board sets the speed, and D10 can only be on or off while servos are in use. Move it to D3, D5, D6 or D11.'],
  ['a battery with nothing on its -', swap(swap(L298N, ['battery.-', 'driver.GND'], ['uno.GND2', 'driver.GND']), ['battery.-', 'uno.GND'], null), 'The 2 x 18650 battery pack has nothing on -, so no current can flow. Join it to GND.'],
  ['a battery with nothing on its +', swap(swap(power, ['battery.+', 'uno.VIN'], null), ['battery.-', 'uno.GND'], ['battery.-', 'uno.GND']), 'The 2 x 18650 battery pack has nothing on +, so no current can flow. Join it to what it feeds.'],
  ['an LED with no resistor behind a button', plus(power, { button: 'button-6mm', led: 'led-red-5mm' }, [['uno.5V', 'button.1'], ['button.3', 'led.A'], ['led.K', 'uno.GND2']]), 'The Red LED has no resistor, so it would burn out. Put one of 220 Ω between 5V and its A.'],
  ['two LEDs in a row with no resistor', plus(power, { a: 'led-red-5mm', b: 'led-red-5mm' }, [['uno.D13', 'a.A'], ['a.K', 'b.A'], ['b.K', 'uno.GND2']]), 'has no resistor, so it would burn out. Put one of 220 Ω between D13 and its A.'],
  ['a button that puts the battery on a pin', plus(power, { button: 'button-6mm', r: 'resistor-10k' }, [['battery.+', 'button.1'], ['button.3', 'uno.D2'], ['r.1', 'uno.D2'], ['r.2', 'uno.GND2']]), 'Pressing the Push button puts 8.0 V on D2, which takes 5.5 V at most. Take the button to 5V in place of the battery.'],
  ['the same with nothing holding the pin low', plus(power, { button: 'button-6mm' }, [['battery.+', 'button.1'], ['button.3', 'uno.D2']]), 'Pressing the Push button puts 8.0 V on D2, which takes 5.5 V at most. Wire the button to GND in place of the battery, and use INPUT_PULLUP.'],
  ['a knob across the battery', swap(KNOB, ['uno.5V', 'knob.3'], ['battery.+', 'knob.3']), 'Turned up, the Potentiometer puts 8.0 V on A1, which takes 5.5 V at most. Wire its 3 to 5V instead.'],
  ['a driver that’s never woken', swap(TB6612, ['uno.5V', 'driver.STBY'], null), 'The TB6612FNG motor driver has nothing on STBY, so it stays asleep. Join it to 5V.'],
  ['a driver with no speed', swap(TB6612, ['uno.D5', 'driver.PWMA'], null), 'The TB6612FNG motor driver has nothing on PWMA, so what’s on AO1 and AO2 can’t turn. Join it to a pin with PWM, or to 5V for full speed.'],
  ['a driver told nothing', swap(swap(L298N, ['uno.D7', 'driver.IN1'], null), ['uno.D8', 'driver.IN2'], null), 'The L298N motor driver board has nothing on IN1 or IN2, so what’s on OUT1 and OUT2 can’t turn.'],
  ['a distance sensor that’s never asked', swap(SONAR, ['uno.D12', 'sonar.TRIG'], null), 'The HC-SR04 distance sensor has nothing on TRIG, so it never measures.'],
  ['a distance sensor nobody hears', swap(SONAR, ['sonar.ECHO', 'uno.D11'], null), 'The HC-SR04 distance sensor has nothing on ECHO, so nothing hears what it measures.'],
  ['an encoder nobody reads', swap(swap(ENCODER, ['left.H1', 'uno.D2'], null), ['left.H2', 'uno.D3'], null), 'The TT gear motor with encoder has nothing on H1 or H2, so nothing hears its encoder.'],
  ['a servo with no signal', swap(SERVO, ['uno.D9', 'servo.SIG'], null), 'The SG90 micro servo has nothing on SIG, so nothing tells it where to go.'],
  ['an amplifier nobody reads', swap(SCALE, ['amp.DT', 'uno.D4'], null), 'has nothing on DT, so nothing hears what it measures.'],
  ['a line sensor nobody reads', swap(swap(LINE, ['eye.AOUT', 'uno.A0'], null), ['eye.DOUT', 'uno.D4'], null), 'The Infrared line sensor has nothing on AOUT or DOUT, so nothing hears what it measures.'],
  ['a knob with only its middle wired', swap(swap(KNOB, ['uno.5V', 'knob.3'], null), ['uno.GND2', 'knob.1'], null), 'The Potentiometer has nothing on 1 or 3, so its 2 reads the same however it’s turned. Wire one to GND and the other to 5V.'],
  ['a knob with both ends on GND', swap(KNOB, ['uno.5V', 'knob.3'], ['uno.GND3', 'knob.3']), 'The Potentiometer has 1 and 3 both on GND, so its 2 reads the same however it’s turned.'],
  ['a knob with one end loose', swap(KNOB, ['uno.5V', 'knob.3'], null), 'The Potentiometer has nothing on 3, so its 2 reads the same however it’s turned. Wire it to 5V.'],
  ['a sensor’s voltage with no shared ground', { parts: { ...LINE.parts, ...APART }, wires: [...power.wires, ['apart.+', 'eye.VCC'], ['apart.-', 'eye.GND'], ['eye.AOUT', 'uno.A0']] }, 'share no ground, so the signals between them mean nothing. Join their grounds.'],
  ['a knob on a supply of its own', { parts: { ...KNOB.parts, ...APART }, wires: [...power.wires, ['apart.+', 'knob.3'], ['apart.-', 'knob.1'], ['knob.2', 'uno.A1']] }, 'The Potentiometer’s supply shares no ground with the Arduino Uno R3, so what it reads means nothing. Join their grounds.'],
  ['an L298N’s 5 V joined to ground', plus(L298N, {}, [['driver.5V', 'driver.GND']]), '5V and GND are joined on the L298N motor driver board, which shorts it. Remove the wire that joins them.'],
  ['two servos on an L298N’s 5 V', plus(swap(L298N, ['battery.+', 'uno.VIN'], null), { a: 'servo-sg90', b: 'servo-sg90' }, [['driver.5V', 'uno.5V'], ['uno.5V', 'a.V+'], ['uno.GND2', 'a.GND'], ['uno.D3', 'a.SIG'], ['uno.5V', 'b.V+'], ['uno.GND3', 'b.GND'], ['uno.D11', 'b.SIG']]), 'The 2 motors on the L298N motor driver board’s 5V can take 1.2 A when they start, and it gives 0.5 A at most.'],
  ['a button that shorts 5 V, with its pin on the far side', plus(power, { button: 'button-6mm' }, [['uno.5V', 'button.1'], ['button.3', 'uno.GND2'], ['button.4', 'uno.D2']]), 'Pressing the Push button joins 5V to GND, which shorts it.'],
  ['too many volts for a servo', plus(power, { servo: 'servo-sg90' }, [['battery.+', 'servo.V+'], ['uno.GND2', 'servo.GND'], ['uno.D9', 'servo.SIG']]), 'would get 8.0 V on V+, which takes 6 V at most. Give it a supply of its own, of 6 V or less.'],
  ['a battery on the board’s 5 V', { ...power, wires: [['battery.+', 'uno.5V'], ['battery.-', 'uno.GND']] }, 'The Arduino Uno R3 would get 8.0 V on 5V, which takes 6 V at most. Wire that supply to VIN instead.'],
  ['a battery on a signal pin', plus(power, {}, [['battery.+', 'uno.D3']]), 'The Arduino Uno R3 would get 8.0 V on D3, which takes 5.5 V at most. Remove the wire.'],
  ['a battery on a measuring pin', plus(power, {}, [['battery.+', 'uno.A0']]), 'Remove the wire. To measure it, divide it with two resistors first.'],
  ['a sensor with GND on 5V', swap(SONAR, ['uno.GND2', 'sonar.GND'], ['uno.5V', 'sonar.GND']), 'The HC-SR04 distance sensor has GND on 5V. Move it to GND.'],
  ['a servo with only its GND on the battery', swap(swap(SERVO, ['uno.GND2', 'servo.GND'], ['battery.+', 'servo.GND']), ['uno.5V', 'servo.V+'], null), 'The SG90 micro servo has GND on the battery. Move it to GND.'],
  ['a robot with no battery', { parts: { uno: 'uno-r3', driver: 'l298n', left: 'tt-motor' }, wires: [['uno.VIN', 'driver.12V'], ['uno.GND', 'driver.GND'], ['uno.D7', 'driver.IN1'], ['uno.D8', 'driver.IN2'], ['driver.OUT1', 'left.M+'], ['driver.OUT2', 'left.M-']] }, 'The Arduino Uno R3 has no power. Wire a battery’s + to VIN.'],
  ['a driver’s output on a pin of the board', plus(L298N, {}, [['driver.OUT1', 'uno.D4']]), 'OUT1 on the L298N motor driver board is an output for a motor, and it’s joined to D4, which it can burn out. Pins of the Arduino Uno R3 go to its inputs, such as IN1.'],
  ['a sensor run off a motor’s output', plus(L298N, { eye: 'line-sensor' }, [['driver.OUT1', 'eye.VCC'], ['uno.GND2', 'eye.GND'], ['eye.AOUT', 'uno.A0']]), 'The Infrared line sensor has VCC on OUT1, which gives no steady power. Wire it to 5V.'],
  ['a knob wired one pin over', swap(swap(KNOB, ['uno.5V', 'knob.3'], ['uno.5V', 'knob.2']), ['knob.2', 'uno.A1'], ['uno.A1', 'knob.3']), 'The Potentiometer has 5V on its middle pin, 2, so turning it to one end shorts it. Swap 2 and 3: the middle goes to A1.'],
  ['5 V on the board’s VIN', { parts: { ...APART, uno: 'uno-r3' }, wires: [['apart.+', 'uno.VIN'], ['apart.-', 'uno.GND']] }, 'The Arduino Uno R3 has 5 V on VIN, which needs 7 V or more. Wire it to 5V instead.'],
  ['an L298N’s 5 V on the board’s VIN', plus(swap(L298N, ['battery.+', 'uno.VIN'], null), {}, [['driver.5V', 'uno.VIN']]), 'The Arduino Uno R3 has 5 V on VIN, which needs 7 V or more. Wire it to 5V instead.'],
  ['5 V for an L298N', swap(L298N, ['battery.+', 'driver.12V'], ['uno.5V', 'driver.12V']), 'The L298N motor driver board has 5 V on 12V, which needs 7 V or more. Wire it to a battery.'],
  ['a sensor with both power pins on GND', swap(SONAR, ['uno.5V', 'sonar.VCC'], ['uno.GND3', 'sonar.VCC']), 'The HC-SR04 distance sensor has VCC on GND, so it gets no power. Move it to 5V.'],
  ['a servo’s plug turned round', swap(swap(SERVO, ['uno.GND2', 'servo.GND'], ['uno.D9', 'servo.GND']), ['uno.D9', 'servo.SIG'], ['uno.GND2', 'servo.SIG']), 'The SG90 micro servo has SIG on GND, so nothing tells it where to go. Move it to a pin of the Arduino Uno R3.'],
  ['a sensor’s header shifted along', { ...SONAR, wires: [...power.wires, ['uno.D12', 'sonar.VCC'], ['uno.5V', 'sonar.TRIG'], ['uno.GND2', 'sonar.ECHO'], ['uno.D11', 'sonar.GND']] }, 'The HC-SR04 distance sensor has TRIG on 5V, so it never measures. Move it to a pin of the Arduino Uno R3.'],
  ['a driver held asleep', swap(TB6612, ['uno.5V', 'driver.STBY'], ['uno.GND2', 'driver.STBY']), 'The TB6612FNG motor driver has STBY on GND, so it stays asleep. Join it to 5V.'],
  ['a button with its resistor on the same side', plus(power, { button: 'button-6mm', r: 'resistor-10k' }, [['uno.5V', 'button.1'], ['button.3', 'uno.D2'], ['r.1', 'uno.5V'], ['r.2', 'uno.D2']]), 'D2 reads the same whether the Push button is pressed or not, because its resistor goes to 5V too. Take the resistor to GND.'],
  ['the same on GND', plus(BUTTON, { r: 'resistor-10k' }, [['r.1', 'uno.GND2'], ['r.2', 'uno.D2']]), 'because its resistor goes to GND too. Take the resistor to 5V.'],
  ['a button wired on one side', plus(power, { button: 'button-6mm' }, [['uno.GND2', 'button.1'], ['button.2', 'uno.D2']]), 'The Push button has 1 and 2 joined inside, so pressing it changes nothing. Move one of those wires to 3 or 4.'],
  ['the same with a wire on its other side', plus(BUTTON, {}, [['uno.GND2', 'button.2']]), 'The Push button has 1 and 2 joined inside, so pressing it changes nothing.'],
  ['two sensors on one pin', plus(LINE, { other: 'line-sensor' }, [['uno.5V', 'other.VCC'], ['uno.GND2', 'other.GND'], ['other.AOUT', 'uno.A0']]), 'AOUT on the Infrared line sensor and AOUT on the Infrared line sensor are both on A0, so it can’t tell them apart. Give each a pin of its own.'],
  ['a buzzer the wrong way round on a pin', { ...BUZZER, wires: [...power.wires, ['uno.D6', 'buzzer.-'], ['uno.GND2', 'buzzer.+']] }, 'The Buzzer has + on GND, so it gets no power. Swap + and -.'],
  ['both leads of a motor in one place', swap(L298N, ['driver.OUT2', 'left.M-'], ['driver.OUT1', 'left.M-']), 'The TT gear motor has M+ and M- both on OUT1, so it can’t turn.'],
  ['a motor between two halves of a driver', swap(L298N, ['driver.OUT2', 'left.M-'], ['driver.OUT3', 'left.M-']), 'The TT gear motor is between OUT1 and OUT3, which are for different motors. Move it to OUT1 and OUT2.'],
  ['a driver’s output on ground', plus(L298N, {}, [['driver.OUT2', 'battery.-']]), 'OUT2 on the L298N motor driver board is an output, and it goes straight to GND.'],
  ['a driver’s output on the battery', plus(L298N, {}, [['driver.OUT2', 'battery.+']]), 'OUT2 on the L298N motor driver board is an output, and it goes straight to the battery.'],
  ['an LED with no resistor on a driver', plus({ ...L298N, parts: { led: 'led-red-5mm', ...L298N.parts } }, {}, [['driver.OUT1', 'led.A'], ['led.K', 'uno.GND2']]), 'between OUT1 and its A.'],
  ['three packs in a row on an L298N', { parts: { ...L298N.parts, second: 'battery-2s-18650' }, wires: [...L298N.wires.filter(([a]) => a !== 'battery.-'), ['second.+', 'battery.-'], ['second.-', 'uno.GND'], ['second.-', 'driver.GND']] }, 'would get 16.1 V on 12V, which takes 12 V at most. Use a battery with a lower voltage.'],
]
it('says one thing about a part that’s wired backwards, and not to join its GND, which would short the board', () => {
  for (const [rig, id, vcc] of [[SONAR, 'sonar', 'VCC'], [LINE, 'eye', 'VCC'], [SERVO, 'servo', 'V+']] as const) {
    const wires = rig.wires.map(([a, b]): [string, string] => (b === `${id}.${vcc}` ? [a, `${id}.GND`] : b === `${id}.GND` ? [a, `${id}.${vcc}`] : [a, b]))
    expect(says({ ...rig, wires })).toEqual([expect.stringMatching(/is the wrong way round: its GND is on the \+ side\. Swap GND and/)])
  }
})
it('says which two wires to swap when a driver is backwards, and nothing about what it feeds', () => {
  const other: Record<string, string> = { 'driver.12V': 'driver.GND', 'driver.GND': 'driver.12V', 'uno.VIN': 'uno.GND', 'uno.GND': 'uno.VIN' }
  const turned = (rig: Rig, id: string): Rig => ({ ...rig, wires: rig.wires.map(([a, b]) => [a, a.startsWith('battery') && b.startsWith(id) ? other[b]! : b]) })
  const feeds = plus(L298N, {}, [['driver.5V', 'uno.5V']])
  expect(says(turned(feeds, 'driver'))).toEqual(['The L298N motor driver board is the wrong way round: its GND is on the + side. Swap GND and 12V.'])
  const fromDriver = swap(feeds, ['battery.+', 'uno.VIN'], null)
  expect(says({ ...fromDriver, wires: fromDriver.wires.map(([a, b]) => [a === 'battery.+' ? 'battery.-' : a === 'battery.-' ? 'battery.+' : a, b]) })).toEqual(['The 2 x 18650 battery pack is the wrong way round: its + goes to ground. Swap its two wires.'])
  for (const rig of [feeds, TB6612]) expect(says(turned(rig, 'uno'))).toEqual(['The Arduino Uno R3 is the wrong way round: its GND is on the + side. Swap GND and VIN.'])
})
it('names a reversed battery, and not a button that’s fine', () => {
  expect(says({ ...BUTTON, wires: [['battery.-', 'uno.VIN'], ['battery.+', 'uno.GND'], ...BUTTON.wires.slice(2)] })).toEqual(['The 2 x 18650 battery pack is the wrong way round: its + goes to ground. Swap its two wires.'])
})
it('names the LED that the resistor goes next to, whichever is listed first', () => {
  const said = check(plus(power, { low: 'led-red-5mm', high: 'led-red-5mm' }, [['uno.D13', 'high.A'], ['high.K', 'low.A'], ['low.K', 'uno.GND2']]))
  expect(said.map((p) => p.pins)).toEqual([['high.A']])
})
it.each(MISTAKES)('catches %s', (_, rig, message) => {
  const found = check(rig)
  expect(found.map((p) => p.message).join('\n')).toContain(message)
  // Said once, pointing at pins that exist.
  expect(new Set(found.map((p) => p.message)).size).toBe(found.length)
  for (const p of found) for (const pin of p.pins) expect(rig.parts).toHaveProperty(pin.slice(0, pin.indexOf('.')))
})
it('asks before running only what would do damage', () => {
  const severity = (name: string) => check(MISTAKES.find(([n]) => n === name)![1]).map((p) => p.severity)
  for (const harm of ['a sensor with GND on 5V', 'a servo with only its GND on the battery', 'a driver’s output on a pin of the board', 'a knob wired one pin over', 'a button that puts the battery on a pin', 'a knob across the battery', 'an L298N’s 5 V joined to ground', 'an LED with no resistor behind a button', 'an LED with no resistor', 'a button that shorts the supply', 'a motor on a pin of the board', 'two buzzers on one pin', 'a battery on a 5 V sensor']) expect([harm, severity(harm)[0]]).toEqual([harm, 'fault'])
  for (const harmless of ['three servos on the board’s 5 V', 'an LED the wrong way round', 'a speed wire on a pin with no PWM', 'a knob on a digital pin', 'half an LED']) expect([harmless, severity(harmless)]).toEqual([harmless, ['warning']])
})
it('counts what a driver passes on from the board’s 5 V', () => {
  const both = plus(swap(DRV8833, ['battery.+', 'driver.VIN'], ['uno.5V', 'driver.VIN']), { right: 'tt-motor' }, [['driver.BOUT1', 'right.M+'], ['driver.BOUT2', 'right.M-']])
  expect(says(both).join('\n')).toContain('The 2 motors on the Arduino Uno R3’s 5V can take 2.5 A when they start, and it gives 1.5 A at most.')
})
