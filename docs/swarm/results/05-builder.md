# 05 Builder: results

December 26, 2026. **You can copy a real robot by hand, from an empty bench, and run your own code on it.** A copy of the wall stopper, built
only through the page, stops 15.8 cm from the wall, as the original does.

![A hand-built robot after its run](05-builder-1440.jpg)

## Try it

`npm run dev`, **New robot**, then drag **Two-wheel chassis plate** onto the bench. Tests: `npx vitest run src/app tests/build src/circuits`.

## The wall stopper, from nothing

| | With the mouse | With only the keyboard |
|---|---|---|
| Parts | 10. Four dragged, the rest clicked in the drawer | 10. `/`, part of the name, Tab, Enter |
| Wires | 20. Most by clicking a pin, then another | 20. Tab to a pin, Enter, choose the other, Enter |
| Typed | Where the battery, Uno and driver sit, to match the original | The same, and the whole sketch |
| Result | **Passed at 3.64 s**, moved 121.8 cm | **Passed at 3.63 s**, moved 121.3 cm |

Undo went from the finished robot back to an empty bench, and redo brought it all back. After the last fixes we built it again by script,
pressing the page's own buttons, and it passed at 3.64 s.

**An agent that hadn't seen it before** also built the car, in about 99 mouse presses including wrong turns, and passed at 3.69 s. It built an
arm that lifted the can too. It listed 25 snags and a code review found 20. All are fixed except the two under "Not there". The worst: a
backwards battery and 8 V on a 5 V pin both passed the wiring check, and Start over lost work for good.

## What it does

- **Parts snap** to the nearest place they fit, and every place that fits is ringed while you drag. T turns, F puts it on the other side, arrow
  keys nudge, Esc cancels. The mat says which way is front.
- **Wires** are coloured by what they carry, and pins are drawn over them. Click one to graph its voltage.
- **A check before Run** points at each problem's pin. A fault asks first; you can run it anyway. Voltage limits come from the datasheets, except
  the HC-SR04's, which gives none, so 5.5 V is our estimate.
- **Your work is kept** in the browser, your own parts included. Save a robot to a file, or open one, or open an `.ino`.
- **On a phone** you can watch, run and read everything ([picture](05-builder-375.jpg)). Tapping adds parts, and it says a bigger screen is easier.

## Numbers

| Asked for | Got |
|---|---|
| 50 frames a second while a robot runs | 60 at 1440 x 900, the most the screen allows, for the wall stopper and the arm. The worst frame was 17 ms |

Measured in Edge without a window on this laptop's own graphics chip, with the processor 100% busy. We checked the meter by slowing each
frame by 25 ms, and it read 34.

## Not there, or not checked

- Undo starts afresh after a reload. With one robot open in two tabs, the last one changed is what's kept.
- You can't set goals of your own, or use a part we don't have unless you draw or import its shape.
- The wiring check knows the common mistakes, not all of them. Job 07 adds more.
- A forearm goes on pointing up, while our arm's sketch expects it to point ahead, so turn it 90°. A motor's M− pin can hide under its M+; zoom in or use the list.
- Phones were tested at a phone's size on this computer, not on a real one. No screen reader was tried.
