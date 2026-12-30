// A button from pin 2 to ground. Counts every fall it sees, then only the ones that last, and prints both.
int raw = 0, steady = 0;
bool was = HIGH, held = HIGH;
unsigned long changed = 0;
void setup() {
  Serial.begin(115200);
  pinMode(2, INPUT_PULLUP);
}
void loop() {
  bool now = digitalRead(2);
  if (now != was) {
    changed = millis();
    if (now == LOW) raw++;
    was = now;
  }
  if (now != held && millis() - changed > 10) {
    held = now;
    if (now == LOW) steady++;
    if (now == HIGH) { Serial.print(raw); Serial.print(' '); Serial.println(steady); }
  }
}
