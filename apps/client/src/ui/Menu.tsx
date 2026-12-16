import { navigate } from './nav';

const COMING = [
  { icon: '🏆', title: 'Career', text: 'Start in a local league and work your way up to the pro tour.' },
  { icon: '🌐', title: 'Online', text: 'Live head-to-head matches, or bowl now and compare scores later.' },
  { icon: '📅', title: 'Leagues & tournaments', text: 'Weekly league nights with handicaps, plus bracket tournaments.' },
  { icon: '🎳', title: 'Pro shop', text: "Today's real bowling balls, drilling layouts, and more oil patterns." },
];

export function Menu() {
  return (
    <div class="screen menu">
      <h1 class="logo">
        PIN<span>ACTION</span>26
      </h1>
      <p class="tagline">3D bowling with real lane physics</p>
      <div class="menu-buttons">
        <button class="primary big" onClick={() => navigate('setup')}>
          Play
        </button>
        <button class="big" onClick={() => navigate('settings')}>
          Settings
        </button>
        <button class="big" onClick={() => navigate('help')}>
          How to play
        </button>
      </div>
      <div class="coming">
        <h2>Coming soon</h2>
        <div class="coming-grid">
          {COMING.map((c) => (
            <div class="coming-card" key={c.title}>
              <div class="coming-icon">{c.icon}</div>
              <div>
                <div class="coming-title">{c.title}</div>
                <div class="coming-text">{c.text}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
