// Prints pins A0 and A1 and digital pin 2, a hundred times a second. Holds pin 9 at quarter power and pin 8 high.
void setup() {
  Serial.begin(115200);
  pinMode(2, INPUT);
  pinMode(8, OUTPUT);
  digitalWrite(8, HIGH);
  analogWrite(9, 64);
}
void loop() {
  Serial.print(analogRead(A0)); Serial.print(' ');
  Serial.print(analogRead(A1)); Serial.print(' ');
  Serial.println(digitalRead(2));
  delay(10);
}
