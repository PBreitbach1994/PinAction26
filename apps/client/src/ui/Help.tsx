import { navigate, returnTo } from './nav';

export function Help() {
  return (
    <div class="screen help">
      <h2>How to play</h2>
      <h3>1. Line up</h3>
      <p>
        Pick where you <b>stand</b> (the board you lay the ball down on) and where you <b>aim</b> (the board you roll over at the arrows, 15
        ft down the lane). The dashed line shows your path. Your release (speed, revs, tilt, rotation) is your bowler's own: enter your
        sensor or tracker numbers in Play. To hook more or less, change <b>balls</b> (cover, surface, layout) or your line.
      </p>
      <h3>2. Swing</h3>
      <p>
        Press <kbd>Space</kbd>, click the lane or tap <b>Bowl</b> to start your swing. Press again to set your <b>power</b> (ball speed).
        The marker turns back: press a third time right on the <b>release line</b>. Early lets the ball drift out; late pulls it in and
        costs revs.
      </p>
      <h3>3. Read the lane</h3>
      <p>
        The ball skids through the oil, hooks when it reaches the dry back end, then rolls into the pins. The sweet spot is the
        <b> pocket</b>: between the 1 and 3 pins for right-handers (1 and 2 for lefties), entering at 4-6°. Slower balls and more revs hook
        more. As you bowl, the oil wears and moves, so your line will need to change. Turn on <b>Show oil</b> to see it, or use{' '}
        <b>Find my line</b> for a tip.
      </p>
      <h3>Keys</h3>
      <ul class="keys">
        <li>
          <kbd>Space</kbd> bowl / swing / release
        </li>
        <li>
          <kbd>A</kbd> <kbd>D</kbd> move your feet
        </li>
        <li>
          <kbd>←</kbd> <kbd>→</kbd> move your target
        </li>
        <li>
          <kbd>C</kbd> find my line · <kbd>O</kbd> show oil · <kbd>M</kbd> mute
        </li>
      </ul>
      <h3>On your phone</h3>
      <p>
        Install PinAction26 as an app: on Android, <b>Install the app</b> on the menu (or the browser's menu, "Install app"); on an iPhone
        or iPad, Share, then <b>Add to Home Screen</b>. It opens full screen, practice games work with no connection, and on iPhone it is
        how notifications are turned on.
      </p>
      <button class="primary" onClick={() => navigate(returnTo.value)}>
        Got it
      </button>
    </div>
  );
}
