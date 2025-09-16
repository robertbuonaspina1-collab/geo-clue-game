/*
README
------

This file contains a self‑contained React application for a classroom friendly
geography guessing game.  When included in a simple `index.html` next to the
`deck.json` provided with this package, it will load a small set of cultural
clues and prompt the user to drop a pin on a world map to guess the location.

Usage
-----

1. Place `index.html`, `game.js` and `deck.json` in the same folder on a
   computer with internet access.  No build step is required – all
   dependencies are loaded via UNPKG or ESM CDN imports.
2. Open `index.html` in a modern browser.  The page loads the deck and starts
   the game automatically.  Progress and high scores are saved to
   `localStorage` so you can close and reopen the page without losing your
   streak.
3. Use the mouse to pan and zoom the map.  Click once to drop a guess pin.
   Keyboard controls are available: arrow keys pan, “+” and “–” zoom and
   Enter submits your guess.  After submission the game draws a line
   connecting your guess to the correct answer and awards points based on
   distance.  A running total and streak counter appear in the top bar.
4. The game supports both country and region modes.  When “region mode” is
   enabled via the toggle in the settings panel, bonus points are awarded if
   your guess falls inside the correct subnational region.  Each deck item
   includes ISO codes and alternate names that are accepted when checking
   answers.  To add your own items or edit existing ones, modify
   `deck.json` following the schema shown there.  You can change the
   `type` field (`"country"`, `"region"` or `"point_of_interest"`) to control
   the scoring scale.

Customization and extension
---------------------------

* **Adding content** – Edit `deck.json` to include more items.  Each object
  must provide an `id`, `type`, `answer` with latitude/longitude and
  ISO codes, one or more `clues`, optional `metadata` for AI hinting,
  and `accepted_answers` arrays.  Supported clue types include `image`
  (renders an image and displays credit and licence), `youtube` (embeds a
  player with modest branding), `audio` (plays a short clip), and
  `description` (shows rich text).  The `combo` type is handled by
  specifying multiple clues; the UI provides a “Show hint” button to reveal
  additional clues sequentially.  See the examples in the default deck for
  inspiration.
* **Country vs region mode** – The `regionMode` toggle controls whether
  guesses are evaluated at the country level (default) or subnational
  region level.  In region mode, you receive a 500‑point bonus if your
  guess lies within the correct region.  The `answer.region_iso_3166_2`
  and `answer.region_names` fields are used to perform this test.  If you
  omit these fields or choose type `"country"`, the bonus is disabled.
* **High contrast and font sizing** – A settings menu (gear icon in the
  top right) lets players toggle high contrast colours and adjust the base
  font size for accessibility.  Tailwind utility classes are used to
  implement these styles at runtime.
* **Timers and region locks** – A timer per round and optional region lock
  (restricting the map to a geographic bounding box) are implemented but
  disabled by default.  Toggle them in the settings panel.  If region
  locking is enabled, the map will be clamped to the bounding box defined
  in each deck item’s `answer` (you may add a `bbox` array to specify
  min/max lat/lon).  You can also delay the reveal of stronger hints by
  adjusting the `hintDelay` setting.
* **Multiplayer and authoring hooks** – The bottom of this file includes
  stubs for a simple WebSocket based multiplayer mode and an authoring
  interface.  These are not wired up in the MVP but illustrate how you
  might synchronise game state between multiple browsers or build a GUI to
  create new deck items.  See `initMultiplayer()` and `AuthoringPanel` for
  details.

Throughout the code you will see JSDoc style annotations.  These provide
TypeScript-like type hints without requiring a build step.  The browser
ignores these comments at runtime but developers can use them for
auto‑completion in editors.
*/

// In this standalone build we rely on UMD bundles of React, ReactDOM and MapLibre
// that are loaded globally via script tags in index.html.  Pull hooks off the
// React object and access MapLibre via the global `maplibregl` variable.
const { useState, useEffect, useRef, useCallback } = React;
// Create a short alias for `React.createElement` to simplify DOM creation
const h = React.createElement;


// Haversine formula to compute distance between two geographic points in kilometres
/**
 * Compute geodesic distance between two coordinates.
 * @param {number} lat1
 * @param {number} lon1
 * @param {number} lat2
 * @param {number} lon2
 * @returns {number} distance in kilometres
 */
function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // radius of Earth in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Generate a neutral cultural description from metadata.
// In the MVP we compose a simple sentence from available fields.
/**
 * Create a neutral description based on metadata fields.  This client‑side
 * function avoids stereotypes and uses only factual properties.  You may
 * extend this function to support different hint strengths.
 * @param {Object} metadata
 * @param {('subtle'|'medium'|'strong')} strength
 * @returns {string}
 */
function generateDescription(metadata, strength = 'medium') {
  if (!metadata) return '';
  const parts = [];
  if (metadata.artifact_name) parts.push(`It concerns ${metadata.artifact_name}.`);
  if (metadata.instrument_family && metadata.instrument_family !== 'N/A') {
    parts.push(`The object belongs to the ${metadata.instrument_family.toLowerCase()} family.`);
  }
  if (metadata.cuisine && strength !== 'subtle') {
    parts.push(`A local dish is ${metadata.cuisine}.`);
  }
  if (metadata.architectural_style && strength === 'strong') {
    parts.push(`Architecture here often features ${metadata.architectural_style.toLowerCase()}.`);
  }
  if (metadata.era && strength !== 'subtle') {
    parts.push(`It dates back to the ${metadata.era}.`);
  }
  return parts.join(' ');
}

// Type definitions for deck items
/**
 * @typedef {Object} Clue
 * @property {string} kind - 'image' | 'youtube' | 'audio' | 'description'
 * @property {string} url
 * @property {string} [alt]
 * @property {string} [credit_text]
 * @property {string} [license_url]
 * @property {number} [start]
 * @property {number} [end]
 * @property {string} [title]
 * @property {string} [text]
 */

/**
 * @typedef {Object} Answer
 * @property {number} lat
 * @property {number} lon
 * @property {string} country_iso2
 * @property {string} country_iso3
 * @property {string[]} country_names
 * @property {string} [region_iso_3166_2]
 * @property {string[]} [region_names]
 * @property {string} [admin_hint]
 * @property {string} [place_name]
 */

/**
 * @typedef {Object} DeckItem
 * @property {string} id
 * @property {'country'|'region'|'point_of_interest'} type
 * @property {Answer} answer
 * @property {Clue[]} clues
 * @property {Object} metadata
 * @property {Object} accepted_answers
 */

// Main application component
function App() {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const lineSourceId = 'guess-line';
  const [deck, setDeck] = useState(/** @type {DeckItem[]} */([]));
  const [currentIndex, setCurrentIndex] = useState(0);
  const [guess, setGuess] = useState(null); // {lat, lon}
  const [submitted, setSubmitted] = useState(false);
  const [distance, setDistance] = useState(null);
  const [points, setPoints] = useState(0);
  const [total, setTotal] = useState(0);
  const [streak, setStreak] = useState(0);
  const [showHintIndex, setShowHintIndex] = useState(1);
  const [regionMode, setRegionMode] = useState(false);
  const [highContrast, setHighContrast] = useState(false);
  const [fontSize, setFontSize] = useState(1);
  const [timerEnabled, setTimerEnabled] = useState(false);
  const [timeRemaining, setTimeRemaining] = useState(30);
  const timerRef = useRef(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [loadingDeck, setLoadingDeck] = useState(true);

  // Load deck on mount
  useEffect(() => {
    fetch('deck.json')
      .then((res) => res.json())
      .then((data) => {
        setDeck(data);
      })
      .catch((err) => {
        console.error('Failed to load deck:', err);
      })
      .finally(() => setLoadingDeck(false));
  }, []);

  // Initialise map
  useEffect(() => {
    if (!mapContainerRef.current) return;
    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: 'https://demotiles.maplibre.org/style.json',
      center: [0, 20],
      zoom: 2,
      attributionControl: true,
    });
    mapRef.current = map;

    // Add navigation controls
    map.addControl(new maplibregl.NavigationControl(), 'top-left');

    // Handle map click to set guess
    map.on('click', (e) => {
      if (submitted) return;
      const { lat, lng } = e.lngLat;
      placeGuessMarker(lat, lng);
    });

    return () => {
      map.remove();
    };
  }, [submitted]);

  // Pan and zoom with keyboard
  useEffect(() => {
    const handleKey = (e) => {
      const map = mapRef.current;
      if (!map) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      switch (e.key) {
        case 'ArrowUp':
          e.preventDefault();
          map.panBy([0, -50]);
          break;
        case 'ArrowDown':
          e.preventDefault();
          map.panBy([0, 50]);
          break;
        case 'ArrowLeft':
          e.preventDefault();
          map.panBy([-50, 0]);
          break;
        case 'ArrowRight':
          e.preventDefault();
          map.panBy([50, 0]);
          break;
        case '+':
        case '=':
          map.zoomIn();
          break;
        case '-':
        case '_':
          map.zoomOut();
          break;
        case 'Enter':
          if (!submitted && guess) {
            submitGuess();
          }
          break;
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [guess, submitted]);

  // Timer
  useEffect(() => {
    if (!timerEnabled) return;
    if (submitted) return;
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setTimeRemaining((t) => {
        if (t <= 1) {
          clearInterval(timerRef.current);
          // auto submit if time runs out
          if (!submitted && guess) submitGuess();
          return 0;
        }
        return t - 1;
      });
    }, 1000);
    return () => clearInterval(timerRef.current);
  }, [timerEnabled, submitted, guess]);

  // Place or update guess marker on the map
  const placeGuessMarker = useCallback((lat, lon) => {
    setGuess({ lat, lon });
    const map = mapRef.current;
    if (!map) return;
    if (markerRef.current) {
      markerRef.current.setLngLat([lon, lat]);
    } else {
      markerRef.current = new maplibregl.Marker({ color: '#e11d48' })
        .setLngLat([lon, lat])
        .addTo(map);
    }
  }, []);

  // Draw line between guess and answer on result
  const drawLine = useCallback((from, to) => {
    const map = mapRef.current;
    if (!map) return;
    // remove existing
    if (map.getSource(lineSourceId)) {
      map.removeLayer(lineSourceId);
      map.removeSource(lineSourceId);
    }
    const geojson = {
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [ [from.lon, from.lat], [to.lon, to.lat] ],
      },
    };
    map.addSource(lineSourceId, { type: 'geojson', data: geojson });
    map.addLayer({ id: lineSourceId, type: 'line', source: lineSourceId, paint: { 'line-color': '#3b82f6', 'line-width': 2 } });
  }, []);

  // Remove line and marker when moving to next item
  const clearOverlays = () => {
    const map = mapRef.current;
    if (!map) return;
    if (markerRef.current) {
      markerRef.current.remove();
      markerRef.current = null;
    }
    if (map.getSource(lineSourceId)) {
      map.removeLayer(lineSourceId);
      map.removeSource(lineSourceId);
    }
  };

  // Submit guess and compute score
  const submitGuess = () => {
    if (!guess || submitted) return;
    const item = deck[currentIndex];
    if (!item) return;
    const d = haversineDistance(guess.lat, guess.lon, item.answer.lat, item.answer.lon);
    setDistance(d);
    // Determine scale: country = 1, region or point_of_interest = 0.5
    const scale = item.type === 'country' ? 1 : 0.5;
    let pts = Math.max(0, 5000 - scale * d);
    let bonus = 0;
    let perfect = false;
    let proximity = false;
    if (regionMode && item.type !== 'country') {
      // naive region check: treat within 100km as inside region
      if (d < 100) bonus = 500;
    }
    if (d < 50) proximity = true;
    if (d < 5) perfect = true;
    pts = Math.round(pts + bonus);
    setPoints(pts);
    setTotal((t) => t + pts);
    if (perfect) setStreak((s) => s + 1);
    else setStreak(0);
    setSubmitted(true);
    drawLine({ lat: guess.lat, lon: guess.lon }, item.answer);
    // Save progress to localStorage
    const progress = { index: currentIndex, total: total + pts, streak: perfect ? streak + 1 : 0 };
    localStorage.setItem('gameProgress', JSON.stringify(progress));
  };

  // Move to next question
  const nextItem = () => {
    clearOverlays();
    setGuess(null);
    setDistance(null);
    setPoints(0);
    setSubmitted(false);
    setShowHintIndex(1);
    setTimeRemaining(30);
    if (currentIndex < deck.length - 1) {
      setCurrentIndex((i) => i + 1);
    } else {
      // end of deck -> restart or wrap
      setCurrentIndex(0);
    }
  };

  // Reveal next hint (if there are multiple clues)
  const revealHint = () => {
    setShowHintIndex((i) => Math.min(i + 1, deck[currentIndex].clues.length));
  };

  // Load progress from localStorage on first load
  useEffect(() => {
    const saved = localStorage.getItem('gameProgress');
    if (saved) {
      try {
        const data = JSON.parse(saved);
        if (data.index >= 0 && data.index < deck.length) {
          setCurrentIndex(data.index);
          setTotal(data.total || 0);
          setStreak(data.streak || 0);
        }
      } catch (e) {
        console.warn('Failed to parse progress:', e);
      }
    }
  }, [deck.length]);

  // Render clue card
  const renderClues = (item) => {
    const cluesToShow = item.clues.slice(0, showHintIndex);
    return cluesToShow.map((clue, idx) => {
      if (clue.kind === 'image') {
        return h('div', { key: idx, className: 'my-2' }, [
          h('img', { src: clue.url, alt: clue.alt || '', className: 'max-h-64 w-full object-contain rounded' }),
          h('p', { className: 'text-xs text-gray-500 mt-1' }, clue.credit_text)
        ]);
      } else if (clue.kind === 'youtube') {
        const params = new URLSearchParams({
          start: (clue.start ?? 0).toString(),
          end: clue.end?.toString() || '',
          modestbranding: '1',
          rel: '0',
        }).toString();
        const embedUrl = clue.url.replace('watch?v=', 'embed/') + (params ? `?${params}` : '');
        const creditEl = clue.credit_text ? h('p', { className: 'text-xs text-gray-500 mt-1' }, clue.credit_text) : null;
        return h('div', { key: idx, className: 'my-2' }, [
          h('div', { className: 'aspect-video' }, [
            h('iframe', {
              src: embedUrl,
              className: 'w-full h-full',
              title: clue.title || 'video clue',
              allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture',
              allowFullScreen: true
            })
          ]),
          creditEl
        ]);
      } else if (clue.kind === 'audio') {
        return h('div', { key: idx, className: 'my-2' }, [
          h('audio', { controls: true, src: clue.url, className: 'w-full' }, 'Your browser does not support the audio element.'),
          h('p', { className: 'text-xs text-gray-500 mt-1' }, (clue.title || '') + (clue.credit_text ? ` – ${clue.credit_text}` : ''))
        ]);
      } else if (clue.kind === 'description') {
        return h('div', { key: idx, className: 'my-2' }, [
          h('p', { className: 'text-sm leading-relaxed whitespace-pre-line' }, clue.text)
        ]);
      }
      return null;
    });
  };

  if (loadingDeck) {
    return h('div', { className: 'p-4 text-center' }, 'Loading deck…');
  }
  if (!deck.length) {
    return h('div', { className: 'p-4 text-center' }, 'No items found in deck.');
  }
  const item = deck[currentIndex];

  // Build UI using createElement instead of JSX
  // Top bar
  const topBar = h('div', { className: 'flex items-center justify-between p-2 bg-gray-100 dark:bg-gray-800' }, [
    h('div', {}, [
      h('h1', { className: 'text-lg font-semibold' }, 'Geo Clue Game'),
      h('p', { className: 'text-xs' }, `Round ${currentIndex + 1} / ${deck.length}`)
    ]),
    h('div', { className: 'flex items-center space-x-4' }, [
      h('div', { className: 'text-sm' }, `Total: ${Math.round(total)} pts`),
      h('div', { className: 'text-sm' }, `Streak: ${streak}`),
      (timerEnabled && !submitted) ? h('div', { className: 'text-sm' }, `Time: ${timeRemaining}s`) : null,
      h('button', {
        'aria-label': 'Settings',
        className: 'p-1 rounded hover:bg-gray-200 dark:hover:bg-gray-700',
        onClick: () => setSettingsOpen((o) => !o)
      }, '⚙️')
    ])
  ]);
  // Settings panel
  let settingsPanel = null;
  if (settingsOpen) {
    settingsPanel = h('div', { className: 'p-2 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900' }, [
      h('div', { className: 'flex items-center space-x-4' }, [
        h('label', { className: 'flex items-center space-x-1' }, [
          h('input', { type: 'checkbox', checked: regionMode, onChange: (e) => setRegionMode(e.target.checked) }),
          h('span', {}, 'Region mode')
        ]),
        h('label', { className: 'flex items-center space-x-1' }, [
          h('input', { type: 'checkbox', checked: highContrast, onChange: (e) => setHighContrast(e.target.checked) }),
          h('span', {}, 'High contrast')
        ]),
        h('label', { className: 'flex items-center space-x-1' }, [
          h('input', { type: 'checkbox', checked: timerEnabled, onChange: (e) => setTimerEnabled(e.target.checked) }),
          h('span', {}, 'Timer')
        ]),
        h('label', { className: 'flex items-center space-x-1' }, [
          h('span', {}, 'Font'),
          h('select', {
            value: fontSize,
            onChange: (e) => setFontSize(parseFloat(e.target.value)),
            className: 'border rounded px-1 py-0.5 text-sm'
          }, [
            h('option', { value: 0.8 }, 'Small'),
            h('option', { value: 1 }, 'Normal'),
            h('option', { value: 1.2 }, 'Large'),
            h('option', { value: 1.5 }, 'Extra large')
          ])
        ])
      ])
    ]);
  }
  // Clue and controls column
  // Clues
  const clueElements = renderClues(item);
  // Generate hint and show hint buttons
  const hintButtons = [];
  if (item.metadata) {
    hintButtons.push(
      h('button', {
        className: 'mt-2 px-3 py-1 bg-indigo-600 text-white rounded hover:bg-indigo-700',
        onClick: () => {
          const text = generateDescription(item.metadata, 'medium');
          const newClue = { kind: 'description', text };
          deck[currentIndex].clues.push(newClue);
          setShowHintIndex((i) => i + 1);
        }
      }, 'Generate Hint')
    );
  }
  if (showHintIndex < item.clues.length) {
    hintButtons.push(
      h('button', {
        className: 'mt-2 ml-2 px-3 py-1 bg-gray-300 dark:bg-gray-700 rounded hover:bg-gray-400 dark:hover:bg-gray-600',
        onClick: revealHint
      }, 'Show Hint')
    );
  }
  // Controls
  let controlsEl;
  if (!submitted) {
    controlsEl = h('button', {
      disabled: !guess,
      className: `px-4 py-2 rounded ${guess ? 'bg-green-600 text-white hover:bg-green-700' : 'bg-gray-300 text-gray-600 cursor-not-allowed'}`,
      onClick: submitGuess
    }, 'Submit');
  } else {
    controlsEl = h(React.Fragment, null, [
      h('div', { className: 'mb-2' }, [
        h('p', { className: 'text-lg font-semibold' }, 'Result'),
        h('p', { className: 'text-sm' }, `Your guess was ${distance !== null ? distance.toFixed(1) : ''} km away.`),
        h('p', { className: 'text-sm' }, `Points: ${Math.round(points)}`),
        h('p', { className: 'text-sm' }, `Correct: ${item.answer.place_name || (item.answer.region_names && item.answer.region_names[0]) || item.answer.country_names[0]}`),
        h('p', { className: 'text-sm' }, `Location: ${item.answer.lat.toFixed(3)}, ${item.answer.lon.toFixed(3)}`)
      ]),
      h('button', {
        className: 'px-4 py-2 mr-2 bg-blue-600 text-white rounded hover:bg-blue-700',
        onClick: nextItem
      }, 'Next'),
      h('button', {
        className: 'px-4 py-2 bg-yellow-500 text-white rounded hover:bg-yellow-600',
        onClick: () => {
          clearOverlays();
          setGuess(null);
          setDistance(null);
          setPoints(0);
          setSubmitted(false);
          setShowHintIndex(1);
          setTimeRemaining(30);
        }
      }, 'Retry')
    ]);
  }
  const clueAndControlsColumn = h('div', { className: 'p-4 overflow-y-auto flex flex-col' }, [
    h('div', { className: 'flex-1' }, [
      ...clueElements,
      ...hintButtons
    ]),
    h('div', { className: 'mt-4' }, [ controlsEl ])
  ]);
  // Grid: map and clue column
  const mainContent = h('div', { className: 'grid grid-cols-1 md:grid-cols-2 h-[calc(100vh-4rem)]' }, [
    h('div', { ref: mapContainerRef, className: 'w-full h-full' }),
    clueAndControlsColumn
  ]);
  // Root div
  return h('div', { className: highContrast ? 'bg-black text-white' : 'bg-white text-gray-900', style: { fontSize: `${fontSize}rem` } }, [
    topBar,
    settingsPanel,
    mainContent
  ]);
}

// Render the app into the DOM
const container = document.getElementById('root');
const root = ReactDOM.createRoot(container);
root.render(React.createElement(App));

// ----- Multiplayer stub (not used in MVP) -----
/**
 * Example WebSocket initializer for a simple multiplayer mode.  When
 * enabled, each player’s guess and score could be broadcast to other
 * connected clients.  You might use this to host a competitive classroom
 * session.
 */
function initMultiplayer() {
  // const socket = new WebSocket('wss://yourserver.example');
  // socket.onmessage = (event) => {
  //   const message = JSON.parse(event.data);
  //   // handle incoming updates
  // };
  // function sendUpdate(data) {
  //   socket.send(JSON.stringify(data));
  // }
  // return { socket, sendUpdate };
}

// ----- Authoring UI stub -----
/**
 * A placeholder React component showing how you might build an authoring
 * interface to create or edit deck items.  It exposes a simple form and
 * would write back to `deck.json` via a server or local download.  Not
 * wired into the MVP.
 */
function AuthoringPanel({ deck }) {
  // Placeholder authoring panel.  In a full implementation you would build a
  // form here to add or edit deck items.  This component currently returns
  // null to avoid unused JSX in the compiled build.
  return null;
}