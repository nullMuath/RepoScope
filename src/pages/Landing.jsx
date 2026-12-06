import { useEffect, useRef } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { mountLanding } from '../components/landing/mountLanding';
import SiteFooter from '../components/layout/SiteFooter';
import RepoLink from '../components/layout/RepoLink';
import UserMenu from '../components/layout/UserMenu';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import '../styles/landing.css';

const BAND_B = 'time machine ✦ graveyard ✦ ask the repo ✦ bus factor ✦ wrapped ✦ '.repeat(8);
const BAND_A = 'read the repo before you read the code ✦ '.repeat(8);

/** The landing page. Markup here, behaviour in mountLanding. */
export default function Landing() {
  const root = useRef(null);
  const { user } = useAuth();
  useDocumentTitle();
  useEffect(() => mountLanding(root.current), []);

  return (
    <div className="landing" ref={root}>
      <header>
        <Link className="logo" to="/"><i />RepoScope</Link>
        <RepoLink />
        <nav>
          <NavLink to="/explore">Explore</NavLink>
          <NavLink to="/compare">Compare</NavLink>
          <NavLink to="/demo">Demo</NavLink>
          <a href="#features">Features</a>
        </nav>
        <div className="acts">
          {user && <Link className="btn" to="/dashboard">Workspace</Link>}
          <UserMenu />
        </div>
      </header>

      <main id="top">
        <section className="hero">
          <div className="aurora" aria-hidden="true" />
          <aside className="rail mono" aria-hidden="true"><span className="v">Sample repository · branch main</span><span className="v">Scroll to inspect ←</span></aside>
          <div className="intro">
            <h1 aria-label="RepoScope"><span aria-hidden="true">Repo</span><span className="out" aria-hidden="true">Scope</span></h1>
            <p className="tag grain">see through your code</p>
            <p className="lead">Paste a GitHub repo. Get a map of every file, who touched it, and everything that quietly died along the way.</p>
            <div id="scan">
              <div className="hero-cta">
                <Link className="btn main" to="/demo">Click here to see a demo →</Link>
                <RepoLink className="btn icon" />
              </div>
            </div>
            <div className="paste hand" aria-hidden="true">
              <svg viewBox="0 0 70 50"><path className="arr" d="M66 42C44 44 20 34 10 8M3 19L10 7L21 15" /></svg>
              <span>click, it won't bite</span>
            </div>
          </div>
          <div className="scope">
            <div className="lens">
              <svg id="scopeSvg" viewBox="0 0 800 800" role="img" aria-label="A radar showing a repository as folders and files, with one risky file highlighted">
                <defs>
                  <radialGradient id="lensBg"><stop offset="0" stopColor="#6a4bff" stopOpacity=".16" /><stop offset=".7" stopColor="#2b1b8a" stopOpacity=".08" /><stop offset="1" stopColor="#2b1b8a" stopOpacity="0" /></radialGradient>
                </defs>
                <circle cx="400" cy="400" r="350" fill="url(#lensBg)" />
                <g className="rings" aria-hidden="true">
                  <circle className="ring-l dash" cx="400" cy="400" r="117" /><circle className="ring-l dash" cx="400" cy="400" r="233" /><circle className="ring-l" cx="400" cy="400" r="350" />
                  <path className="ring-l dash" d="M50 400H750M400 50V750" />
                  <g id="scopeTicks" />
                </g>
                <g className="sweep" id="sweep" aria-hidden="true" />
                <g className="orbit" aria-hidden="true"><path id="orb" d="M400 22a378 378 0 1 1-.1 0" fill="none" /><text><textPath href="#orb" textLength="2370" lengthAdjust="spacing">scan · map · inspect · trace · scan · map · inspect · trace · scan · map · inspect · trace · scan · map · inspect · trace · scan · map · inspect · trace · scan · map · inspect · trace · </textPath></text></g>
                <g id="scopeG" />
                <g className="hand note-h" aria-hidden="true">
                  <text x="560" y="58">this one has your</text>
                  <text x="584" y="96">passwords in it</text>
                  <path className="arr" id="scopeArr" />
                </g>
              </svg>
            </div>
            <p className="readout mono" id="readout" aria-live="polite">Click a node to inspect it · drag to move it</p>
          </div>
        </section>

        <div className="bands" aria-hidden="true">
          <div className="band b grain"><div className="t">{BAND_B}</div></div>
          <div className="band a grain"><div className="t">{BAND_A}</div></div>
        </div>

        <section className="sec" id="demo">
          <div className="side"><h2 className="v">Demo</h2></div>
          <div className="body">
            <p className="repochip mono">nullmuath/totally-secure-app · sample repo, made-up history</p>
            <h3 className="dtitle">Drag the slider. Watch a repo grow.</h3>
            <p className="dsub">Every dot is a file. Every line is an import. Scrub back to day one, then forward to see where it all went wrong. Click any file, or drag it somewhere else.</p>
            <div className="wb">
              <div className="wb-bar mono">
                <span className="wb-badge">demo</span>
                <span className="wb-repo">nullmuath/totally-secure-app</span>
                <span className="wb-branch">⎇ main</span>
                <div className="wb-tabs" role="tablist" aria-label="Sample views">
                  <button role="tab" data-tab="overview">Overview</button>
                  <button role="tab" data-tab="graph" className="on">Graph</button>
                  <button role="tab" data-tab="code">Code</button>
                </div>
                <span className="wb-stats" id="wbStats" />
              </div>
              <div className="wb-body">
                <aside className="wb-tree" id="tree" aria-label="Sample files" />
                <div className="wb-main">
                  <div className="wb-pane ov" id="paneOverview" hidden />
                  <div className="wb-pane" id="paneGraph">
                    <div className="demo">
              <div className="stage" id="stage">
                <p className="note-m" id="noteM" />
                <svg id="g" viewBox="0 0 800 570" role="group" aria-label="Sample repository graph. Use the slider below to change the commit.">
                  <defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#7fb4ff" fillOpacity=".6" /></marker></defs>
                  <g id="edgeG" /><g id="nodeG" /><g id="arrowG" />
                  <foreignObject x="18" y="10" width="210" height="70"><div className="gnote" id="gnote" /></foreignObject>
                </svg>
                <div className="legend mono" aria-hidden="true">
                  <span><i style={{ background: '#d9f7ee' }} />core</span><span><i style={{ background: '#c79bff' }} />pages</span><span><i style={{ background: '#7fb4ff' }} />data</span><span><i style={{ background: '#7c8cff' }} />shared</span><span><i style={{ background: '#ff7a8a' }} />risky</span><span><i style={{ background: '#9a97b0' }} />dead</span><span><i style={{ background: '#ffb347' }} />just added</span>
                </div>
              </div>
                      <aside className="panel" id="panel" aria-live="polite" />
                    </div>
                  </div>
                  <div className="wb-pane cv" id="paneCode" hidden />
                </div>
              </div>
            </div>
            <div className="ctl">
              <div className="ctlrow">
                <button className="play" id="play" aria-label="Play history">▶</button>
                <div className="rangebox">
                  <div className="dragme" id="dragme" hidden><span>drag me!</span><svg viewBox="0 0 44 44" aria-hidden="true"><path className="arr" d="M22 4C14 14 30 24 22 36M12 28L22 38L32 28" /></svg></div>
                  <div className="ticks" id="ticks" />
                  <input id="range" type="range" min="1" max="120" defaultValue="120" aria-label="Commit number" />
                </div>
              </div>
              <p className="tl mono" id="tl" aria-live="polite" />
            </div>
            <div className="asks"><span className="hand">ask the repo:</span>
              <button data-q="0">where are my passwords?</button><button data-q="1">how does login work?</button><button data-q="2">what can I delete?</button>
            </div>
            <p className="demo-live mono">Want a real one? <Link to="/demo">Open the live explorer demo →</Link></p>
          </div>
        </section>

        <section className="sec" id="features">
          <div className="side"><h2 className="v">Features</h2></div>
          <div className="body">
            <h3 className="dtitle">Everything the README forgot to say.</h3>
            <div className="cards">
              <article className="card grain"><span className="stamp">history</span><h3>Time machine</h3><p>Scrub through every commit and watch the repo get built, one file at a time.</p><p className="aside hand">yes, the one above</p></article>
              <article className="card grain"><span className="stamp">cleanup</span><h3>Graveyard</h3><p>Files nobody imports anymore, with the date they died and what killed them.</p><p className="aside hand">rest in peace, old_Home.jsx</p></article>
              <article className="card grain"><span className="stamp">AI</span><h3>Ask the repo</h3><p>"Where is login handled?" The answer is a path through the graph, file by file.</p><p className="aside hand">no digging required</p></article>
              <article className="card grain"><span className="stamp">onboarding</span><h3>Guided tour</h3><p>A reading order for new teammates: the entry point first, then what it leans on.</p><p className="aside hand">like a museum, but for code</p></article>
              <article className="card grain"><span className="stamp">people</span><h3>Bus factor</h3><p>See which files only one person has ever touched, and what breaks if they leave.</p><p className="aside hand">it's always one person</p></article>
              <article className="card grain"><span className="stamp">share</span><h3>Repo Wrapped</h3><p>Your repo's year in eight cards: busiest day, most-rewritten file, 3 AM commits.</p><p className="aside hand">yes, we saw the 3 AM ones</p></article>
            </div>
          </div>
        </section>

        <section className="sec" id="health">
          <div className="side"><h2 className="v">Findings</h2></div>
          <div className="body">
            <h3 className="dtitle">What it tells you.</h3>
            <p className="dsub">Sample findings from the demo repo, sorted by severity.</p>
            <div className="scroll"><table>
              <thead><tr><th>Status</th><th>File</th><th>Finding</th><th>Last change</th></tr></thead>
              <tbody>
                <tr><td className="risk">■ Risk</td><td>passwords.txt</td><td>Plain-text passwords in the repo</td><td>6 days</td></tr>
                <tr><td className="risk">■ Risk</td><td>.env</td><td>Database keys committed to GitHub</td><td>31 days</td></tr>
                <tr><td className="warn">▲ Bus factor</td><td>api.js</td><td>Only one person has ever edited it</td><td>12 days</td></tr>
                <tr><td className="dead">✕ Dead</td><td>final_FINAL_v2.js</td><td>Nobody imports it</td><td>22 days</td></tr>
                <tr><td className="dead">✕ Dead</td><td>old_Home.jsx</td><td>Replaced by Home.jsx, never deleted</td><td>38 days</td></tr>
                <tr><td className="okc">● Fine</td><td>Button.jsx</td><td>Used by 2 files, stable</td><td>3 days</td></tr>
              </tbody>
            </table></div>
          </div>
        </section>

        <section className="cta">
          <div className="aurora" aria-hidden="true" />
          <h2>Point it at your repo.</h2>
          <p className="lead">Sign in with GitHub, pick a repo, drag the slider. Find out what you built.</p>
          <div className="hero-cta">
            <Link className="btn main" to="/login">Sign in with GitHub</Link>
            <Link className="btn" to="/demo">See the demo</Link>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
