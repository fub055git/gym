// Runs the real app.js in a fresh sandbox with just enough of a browser for it to work:
// localStorage, a document whose elements accept anything, and alert/confirm that are recorded.
// Each call gives a clean app, so tests don't leak into each other.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

// An element stand-in: any property read gives another stand-in (callable, so methods work),
// writes are ignored, and the few properties code branches on have plain values.
function fakeElement() {
  const el = new Proxy(function () {}, {
    get(_, key) {
      if (key === 'querySelectorAll') return () => Array.from({ length: 20 }, () => el);
      if (key === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
      if (key === 'style' || key === 'dataset') return {};
      if (['value', 'textContent', 'innerHTML', 'innerText', 'placeholder'].includes(key)) return '';
      if (['checked', 'open', 'disabled'].includes(key)) return false;
      if (key === Symbol.toPrimitive) return () => '';
      if (key === 'then') return undefined;
      return el;
    },
    set: () => true,
    apply: () => el,
  });
  return el;
}

function loadApp(stored = {}) {
  const store = new Map(Object.entries(stored).map(([k, v]) => [`sst_${k}`, JSON.stringify(v)]));
  const dialogs = [];
  let answer = true;
  const el = fakeElement();
  const context = vm.createContext({
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
      clear: () => store.clear(),
    },
    document: { body: el, querySelector: () => el, querySelectorAll: () => Array.from({ length: 20 }, () => el), addEventListener() {}, createElement: () => el },
    // Object URLs for the background photo; Node's own URL only accepts real Blobs
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    navigator: {},
    window: {},
    // The rest timer would otherwise keep the test process alive
    setInterval: () => 0,
    clearInterval() {},
    alert: msg => dialogs.push(`alert: ${msg}`),
    confirm: msg => { dialogs.push(`confirm: ${msg}`); return answer; },
  });
  vm.runInContext(SOURCE, context, { filename: 'app.js' });

  const run = code => vm.runInContext(code, context);
  return {
    app: context,
    run,
    // Sets one of the app's top-level `let` variables, which aren't properties of the sandbox
    set(name, value) { context.__value = value; run(`${name} = __value;`); },
    get: name => run(name),
    stored: key => JSON.parse(store.get(`sst_${key}`) ?? 'null'),
    dialogs,
    answerDialogs(value) { answer = value; },
  };
}

module.exports = { loadApp };
