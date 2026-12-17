/**
 * Named oil patterns with their published length, volume and ratio. The
 * 2026 PBA patterns come from PBA's official pattern sheets; the 2018 PBA
 * versions from a secondary source (bowlingball.com); the Kegel patterns
 * from Kegel's pattern sheets. Each oil map is generated from these numbers
 * (see namedPattern in oil.ts), not copied board by board.
 */
export interface NamedPatternSpec {
  id: string;
  name: string;
  difficulty: 'recreational' | 'challenge' | 'sport';
  length: number;
  volumeMl: number;
  /** Centre-to-outside oil ratio (e.g. 2.5 means 2.5:1). */
  ratio: number;
  description: string;
  sourceUrl: string;
}

export const NAMED_PATTERNS: NamedPatternSpec[] = [
  {
    id: 'pba-cheetah',
    name: 'PBA Cheetah (35 ft)',
    difficulty: 'sport',
    length: 35,
    volumeMl: 28.785,
    ratio: 1.56,
    description:
      'Short, high-volume sport pattern: play as close to the gutter as possible and stay outside as long as you can, with smooth/weak equipment.',
    sourceUrl: 'https://www.pba.com/sites/pba/files/2026-03/2026-pba-animal-cheetah-35.zip',
  },
  {
    id: 'pba-chameleon',
    name: 'PBA Chameleon (39 ft)',
    difficulty: 'sport',
    length: 39,
    volumeMl: 32.935,
    ratio: 2.46,
    description:
      'Medium-length, medium-volume pattern with many options; the best line could be anywhere from the 5 to 15 board, so start with middle-of-the-road equipment and adjust.',
    sourceUrl: 'https://www.pba.com/sites/pba/files/2026-03/2026-pba-animal-chameleon-39.zip',
  },
  {
    id: 'pba-scorpion',
    name: 'PBA Scorpion (43 ft)',
    difficulty: 'sport',
    length: 43,
    volumeMl: 27.06,
    ratio: 3.1,
    description:
      'Medium-long, medium-volume pattern similar in distance to many house shots; start in the track area with strong equipment, then go weaker as you move deeper.',
    sourceUrl: 'https://www.pba.com/sites/pba/files/2026-03/2026-pba-animal-scorpion-43.zip',
  },
  {
    id: 'pba-shark',
    name: 'PBA Shark (48 ft)',
    difficulty: 'sport',
    length: 48,
    volumeMl: 32.435,
    ratio: 2.51,
    description:
      "Long pattern: the outside part of the lane is out of play (don't let the ball get outside the 10 board), keep speed slow, start with aggressive equipment and expect to change as it breaks down.",
    sourceUrl: 'https://www.pba.com/sites/pba/files/2026-03/2026-pba-animal-shark-48.zip',
  },
  {
    id: 'pba-earl-anthony',
    name: 'PBA Earl Anthony (42 ft)',
    difficulty: 'sport',
    length: 42,
    volumeMl: 34.545,
    ratio: 2.89,
    description:
      "Medium-long, heavy-volume 'legends' pattern used for the PBA World Championship; rewards accuracy in the middle of the lane.",
    sourceUrl: 'https://www.pba.com/sites/pba/files/2026-03/2026-pba-earlanthony-42.zip',
  },
  {
    id: 'pba-viper',
    name: 'PBA Viper (36 ft, 2018)',
    difficulty: 'sport',
    length: 36,
    volumeMl: 24.39,
    ratio: 1.96,
    description:
      'Medium-short, medium-volume: begin playing outside but be ready to move as the pattern transitions; start smooth, then switch to equipment that clears the front and hooks more downlane.',
    sourceUrl: 'https://www.bowlingball.com/BowlVersity/2018-PBA-Animal-Patterns-Part-I',
  },
  {
    id: 'pba-wolf',
    name: 'PBA Wolf (33 ft, 2018)',
    difficulty: 'sport',
    length: 33,
    volumeMl: 21.73,
    ratio: 1.21,
    description:
      'Very short, nearly flat pattern: almost no hold anywhere, the ball hooks early; precision and speed control are everything.',
    sourceUrl: 'https://www.bowlingball.com/BowlVersity/2018-PBA-Animal-Patterns-Part-I',
  },
  {
    id: 'pba-bear',
    name: 'PBA Bear (39 ft, 2018)',
    difficulty: 'sport',
    length: 39,
    volumeMl: 24.62,
    ratio: 2.1,
    description:
      'Medium-length, low-ratio pattern (originally 41 ft and described as one of the toughest animal patterns); little miss room to the outside.',
    sourceUrl: 'https://www.bowlingball.com/BowlVersity/2018-PBA-Animal-Patterns-Part-I',
  },
  {
    id: 'pba-dragon',
    name: 'PBA Dragon (45 ft, 2018)',
    difficulty: 'sport',
    length: 45,
    volumeMl: 24.58,
    ratio: 2.03,
    description:
      "Long, low-ratio pattern introduced in 2018; PBA said it 'figures to provide a high level of difficulty' - need to play deep and get the ball through a lot of oil.",
    sourceUrl: 'https://www.bowlingball.com/BowlVersity/2018-PBA-Animal-Patterns-Part-II',
  },
  {
    id: 'kegel-easy-street',
    name: 'Kegel Easy Street (39 ft house shot)',
    difficulty: 'recreational',
    length: 39,
    volumeMl: 22.4,
    ratio: 12.0,
    description:
      "Typical high-ratio house shot: heavy oil in the middle, dry outside, so misses to the outside hook back ('wall') and misses inside hold; very forgiving, high scoring.",
    sourceUrl: 'https://www.czechbowling.cz/files/6gli0qnv62ycrs2c/easy-street-v2.pdf',
  },
  {
    id: 'kegel-abbey-road',
    name: 'Kegel Abbey Road (40 ft)',
    difficulty: 'challenge',
    length: 40,
    volumeMl: 24.2,
    ratio: 3.7,
    description:
      "Medium-length 'challenge' pattern between a house shot and a sport shot: some miss room, but far less than a 10:1+ house shot.",
    sourceUrl: 'https://www.czechbowling.cz/files/849mfworskyqcq2w/abbey-road.pdf',
  },
];
