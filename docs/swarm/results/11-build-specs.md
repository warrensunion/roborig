# 11 Build specs: results

December 26, 2026. **Drop in a robot you've written down, and it's built in front of you, with every line of your spec beside what it became.**
It takes text, spreadsheets, Word documents and CAD assemblies.

![A robot from someone else's notes, after its run](11-build-specs-1440.jpg)

## Try it

`npm run dev`, **New robot**, **Spec**, then drop a file in or paste some text. **How to write one** has an example, and the files in
`tests/spec/theirs/` were written by agents that hadn't seen the app. Tests: `npx vitest run tests/spec`.

## What it had to do

| Asked for | Got |
|---|---|
| The wall stopper, from a spec by someone who hasn't seen `robot.json`, with the same parts, mounts and wires, passes | Yes, from two sheets with nothing to answer, and from a README after two answers. It stops 15.7 cm from the wall at 3.64 s, as the original does |
| A part we don't have, a missing wire and a wrong part number are all named | Yes, all three, in one file |
| One of Warren's own specs comes in | **Not tried. We don't have one yet** |

## What it does

- **Every line gets an answer:** on the robot, a guess to check, a question, or left out. If the robot can't be what a line says, the line keeps
  its own mark even after you accept it, and the page never says "matches every line". A part is never swapped for a similar one unless you pick it.
- **It reads what people write:** tables, bullet lists, `->`, "35 mm back", "USB facing backwards", "left motor red to AO1, black to AO2".
- **CAD:** it works out which way is up, what sits on what, and asks when two ways fit. A part of your own can use its shape from the file.
- **Your changes stay.** Move a part by hand, and later answers leave it where you put it. Drop in a corrected file, and what you added is still
  there. If something has to go, the page says what, and Undo brings it back.
- **Prose and PDFs go to Claude Code,** which has two read-only tools to copy them into a layout RoboRig reads. That adds no bill.
- **A spec can't do anything but describe.** It can't run code, open files or change a goal.

## How it was checked

An agent wrote a robot down in two layouts without knowing how RoboRig reads them, then used the page. Agents that hadn't written the code
reviewed it five times and found 15 problems, then 12, 10, 6 and 4. All were reproduced and fixed, each with a test that failed first. Many of the
later ones came from the fixes before them. The worst: "The robot matches every line" about a robot with its motors at the wrong end.

So specs are also changed at random. Across three spec files, the last 5,000 harmless changes, such as a "Notes" row partway down, never gave
a wrong robot without a word, and the last 5,000 that change what a line means were all noticed. A short version runs with the tests. On nine
specs in other styles, one thing still got by: a stray "Notes" or "Firmware" just above the wires can hide them. The page then says how many
pins have no wire, but not why.

Another agent, using only the two tools, turned a page of prose into 10 parts and 19 wires. Each one matched the notes, and it named what the
notes left out.

The same robot also taught us something real. On four AA cells its motors pull the Uno's 5 V down to 4 V, the distance sensor cuts out, and it
sees a wall that isn't there. RoboRig now says so. On two 18650s it stops 16.5 cm from the wall.

## Numbers

| From dropping the files to seeing the robot | |
|---|---|
| The wall stopper as text, Word or two sheets | 0.05 to 0.11 s |
| The same robot as a CAD assembly | 1.0 and 2.5 s |

Measured in the app with `npm run dev`, two tries of each, with the processor 63% busy. A made-up assembly of 119 pieces took 2.5 s to work out.
Sixty parts all put in one place took 13 s, long enough to freeze the page. They now take 0.8 s, and 110 take 2.6 s (timed in Node).

## Not there, or not checked

- Only plain layouts are read without help. A paragraph is shown as not used. Every review found new wordings it misread, so a real spec will too.
- It knows only the parts here, and one board to a robot. Goals can't come from a spec, only which of our tasks to try.
- The spec is kept with the robot in this browser. A robot saved to a file leaves its spec behind.
- Claude Code itself hasn't been tried on a real PDF. The agent above had the same tools and a text file.
- CAD was tried with files made here in the way CAD programs save them, not with one from Fusion or SolidWorks.
- Screw weight isn't counted. Nothing checks that a CAD frame's holes line up with what's on it.
