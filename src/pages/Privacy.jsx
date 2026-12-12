import LegalPage from '../components/layout/LegalPage';
import { SITE } from '../lib/site';

const mail = <a href={`mailto:${SITE.contactEmail}`}>{SITE.contactEmail}</a>;

const sections = [
  {
    id: 'summary', title: 'The short version',
    body: (
      <ul>
        <li>You can sign in with GitHub or with email and password via Supabase Auth.</li>
        <li>We save the list of repos you open, so your library works.</li>
        <li>When you click "Summarize with AI", a description of the repo (file names, README, manifest files) is sent to an AI provider to write the summary.</li>
        <li>We don't sell your data, show ads, or use trackers.</li>
      </ul>
    ),
  },
  {
    id: 'collect', title: 'What we collect',
    body: (
      <>
        <h3>From GitHub, when you sign in</h3>
        <p>Your GitHub user ID, username, display name, avatar URL, and email address (if GitHub shares it). We only request the <code>read:user</code> scope, which shows us your public repositories and does not let us change anything.</p>
        <h3>If you sign in with email</h3>
        <p>Your email address and password. Supabase handles the password and stores it only as a one-way hash, so nobody can read it, including us.</p>
        <h3>GitHub access token</h3>
        <p>GitHub gives us a token so we can call the GitHub API on your behalf with a higher rate limit. It is kept in your browser's session storage and is deleted when you close the tab or sign out. It is never stored in our database.</p>
        <h3>What you do in RepoScope</h3>
        <p>The repos you open (owner, name, description, stars, language), when you last opened them, and whether you marked them as favorites. The comparisons you run. Profile edits you make (display name, bio).</p>
        <h3>AI summaries</h3>
        <p>The summary text, the repo and commit it belongs to, and when it was created, so the same commit doesn't need to be summarized twice. Only your own account can read it. We also count how many summaries you request per day to enforce a fair-use limit.</p>
        <h3>What we don't collect</h3>
        <p>No payment details, no analytics or advertising trackers, no third-party cookies. We don't store the contents of your source files in our database.</p>
      </>
    ),
  },
  {
    id: 'use', title: 'How we use it',
    body: (
      <ul>
        <li>To sign you in and keep you signed in.</li>
        <li>To show your library and profile.</li>
        <li>To fetch repository data from GitHub when you ask for it.</li>
        <li>To generate and cache AI summaries you request.</li>
        <li>To keep the service running fairly (rate limits, abuse prevention).</li>
      </ul>
    ),
  },
  {
    id: 'share', title: 'Who we share it with',
    body: (
      <>
        <p>Only the services RepoScope runs on, and only what each one needs:</p>
        <ul>
          <li><b>GitHub</b>: sign-in, and the API requests that load repositories.</li>
          <li><b>Supabase</b>: hosts our database and sign-in system.</li>
          <li><b>Google (Gemini API)</b>: receives the parts of a repo needed to answer you: file names, the README, manifest files, and the files you open or ask about, along with your question. Text that looks like a password or key is blanked out first. It does not receive your name or email.</li>
          <li><b>Vercel</b>: hosts the website and sees standard request logs (IP address, browser, and the address of the page you open, which includes the repo's name).</li>
        </ul>
        <p>We don't sell or rent personal data. We'd only disclose it if the law required us to.</p>
      </>
    ),
  },
  {
    id: 'private-repos', title: 'Private repositories',
    body: <p>RepoScope only works with public repositories. It can't open private ones: we never ask GitHub for that permission, and our server refuses them. If that changes, it will need your permission first and this policy will be updated before it does.</p>,
  },
  {
    id: 'storage', title: 'Cookies and local storage',
    body: <p>We use your browser's local storage to keep you signed in (Supabase session) and to remember public repos, AI answers and chats so pages open faster, and session storage for the GitHub token. Signing out clears all of it except display preferences. These are needed for the app to work. We don't use cookies for tracking.</p>,
  },
  {
    id: 'retention', title: 'How long we keep it',
    body: <p>Account and library data are kept until you delete them or ask us to delete your account. Cached AI summaries are tied to a specific commit and may be removed at any time. Our providers keep their own logs under their own policies.</p>,
  },
  {
    id: 'delete', title: 'Your rights and deleting your account',
    body: (
      <>
        <p>You can edit your profile, export a JSON copy of your data, clear your library, or permanently delete your account at any time from the <a href="/profile">Profile &amp; Settings</a> page. If you need help, email {mail} and we'll handle it within 30 days.</p>
        <p>You can also revoke RepoScope's access at any time from GitHub: Settings → Applications → Authorized OAuth Apps.</p>
      </>
    ),
  },
  {
    id: 'security', title: 'Security',
    body: <p>Data is sent over HTTPS. Database access is protected by row-level security, so each account can only read its own library, summaries and profile. API keys for the AI provider stay on the server and are never sent to your browser. No system is perfectly secure, but we try hard.</p>,
  },
  {
    id: 'children', title: 'Children',
    body: <p>RepoScope is not meant for children under 13, which matches GitHub's own minimum age.</p>,
  },
  {
    id: 'changes', title: 'Changes and contact',
    body: <p>If this policy changes, we'll update the date at the top. Questions: {mail}.</p>,
  },
];

export default function Privacy() {
  return <LegalPage title="Privacy policy" updated={SITE.updated} sections={sections} intro="What RepoScope collects, why, and how to get rid of it." />;
}
