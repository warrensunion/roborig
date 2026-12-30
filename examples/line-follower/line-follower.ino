// Follow a black line on a white floor.
// Runs unchanged on a real Uno with an L298N
// driver, two TT motors with encoders and two
// TCRT5000 line sensors, one each side of the line.

const int LEFT_PWM = 5, LEFT_IN1 = 4, LEFT_IN2 = 7;
const int RIGHT_PWM = 6, RIGHT_IN1 = 8, RIGHT_IN2 = 9;
const int LEFT_ENCODER = 2, RIGHT_ENCODER = 3;
const int LEFT_EYE = A0, RIGHT_EYE = A1;

// Black tape reads high and white card reads low.
const int BLACK = 500;
// Speeds are in encoder steps every 10 ms.
// One step is 0.7 mm of floor.
const float CRUISE = 2.25;
// How hard to turn while an eye sees the line, and
// while the line is somewhere between the eyes.
const float TURN = 2.5;
const float DRIFT = 0.25;

// The power that just gets a wheel turning.
const float GUESS = 40;

volatile unsigned int leftSteps = 0, rightSteps = 0;
void leftStep() { leftSteps++; }
void rightStep() { rightSteps++; }

// Holds one wheel at a speed. Most of the power is
// a guess, and the encoder corrects what's left.
struct Wheel {
  int pin;
  float trim;
  void hold(float want, unsigned int steps) {
    float off = want - steps;
    trim = constrain(trim + 0.6 * off, -40, 60);
    analogWrite(pin, constrain(GUESS + 16 * want + trim + 20 * off, 0, 220));
  }
};
Wheel left = {LEFT_PWM, 0}, right = {RIGHT_PWM, 0};
int side = 0;
unsigned long next = 0;
int count = 0;

void setup() {
  Serial.begin(115200);
  pinMode(LEFT_PWM, OUTPUT);
  pinMode(LEFT_IN1, OUTPUT);
  pinMode(LEFT_IN2, OUTPUT);
  pinMode(RIGHT_PWM, OUTPUT);
  pinMode(RIGHT_IN1, OUTPUT);
  pinMode(RIGHT_IN2, OUTPUT);
  attachInterrupt(digitalPinToInterrupt(LEFT_ENCODER), leftStep, CHANGE);
  attachInterrupt(digitalPinToInterrupt(RIGHT_ENCODER), rightStep, CHANGE);

  digitalWrite(LEFT_IN1, HIGH);
  digitalWrite(LEFT_IN2, LOW);
  digitalWrite(RIGHT_IN1, HIGH);
  digitalWrite(RIGHT_IN2, LOW);
  Serial.println("ready");
}

void loop() {
  if (millis() < next) return;
  next += 10;

  noInterrupts();
  unsigned int l = leftSteps, r = rightSteps;
  leftSteps = rightSteps = 0;
  interrupts();

  int leftEye = analogRead(LEFT_EYE), rightEye = analogRead(RIGHT_EYE);
  // Turn towards the eye that sees the line. With the
  // line between them, drift the way it last went.
  bool onLeft = leftEye > BLACK, onRight = rightEye > BLACK;
  if (onLeft != onRight) side = onLeft ? 1 : -1;
  float turn = side * (onLeft != onRight ? TURN : DRIFT);
  left.hold(CRUISE - turn, l);
  right.hold(CRUISE + turn, r);

  if (++count % 20) return;
  Serial.print("eyes ");
  Serial.print(leftEye);
  Serial.print(" ");
  Serial.print(rightEye);
  Serial.print(", steps ");
  Serial.print(l);
  Serial.print(" ");
  Serial.print(r);
  Serial.print(", trim ");
  Serial.print(left.trim);
  Serial.print(" ");
  Serial.println(right.trim);
}
