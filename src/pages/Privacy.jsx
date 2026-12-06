import LegalPage from '../components/layout/LegalPage';
import { SITE } from '../lib/site';

const mail = <a href={`mailto:${SITE.contactEmail}`}>{SITE.contactEmail}</a>;

const sections = [
  {
    id: 'summary', title: 'The short version',
    body: (
      <ul>
        <li>You sign in with GitHub. We get your public profile (name, username, avatar, email if public). Never your password.</li>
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
        <p>Your GitHub user ID, username, display name, avatar URL, and email address (if GitHub shares it). We request the <code>read:user</code> scope only, which does not let us change anything on your account or in your repositories.</p>
        <h3>GitHub access token</h3>
        <p>GitHub gives us a token so we can call the GitHub API on your behalf with a higher rate limit. It is kept in your browser's session storage and is deleted when you close the tab or sign out. It is not stored in our database.</p>
        <h3>What you do in RepoScope</h3>
        <p>The repos you open (owner, name, description, stars, language), when you last opened them, and whether you marked them as favorites. Profile edits you make (display name, bio).</p>
        <h3>AI summaries</h3>
        <p>The summary text, the repo and commit it belongs to, and when it was created, so the same commit doesn't need to be summarized twice. We also count how many summaries you request per day to enforce a fair-use limit.</p>
        <h3>What we don't collect</h3>
        <p>No passwords, no payment details, no analytics or advertising trackers, no third-party cookies. We don't store the contents of your source files in our database.</p>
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
          <li><b>Google (Gemini API)</b>: receives the repo description you send when you click "Summarize with AI". It does not receive your name or email.</li>
          <li><b>Vercel</b>: hosts the website and sees standard request logs (IP address, browser).</li>
        </ul>
        <p>We don't sell or rent personal data. We'd only disclose it if the law required us to.</p>
      </>
    ),
  },
  {
    id: 'private-repos', title: 'Private repositories',
    body: <p>With the <code>read:user</code> scope, RepoScope can only read public repositories. If private-repo support is added later, it will ask for that permission separately and this policy will be updated first.</p>,
  },
  {
    id: 'storage', title: 'Cookies and local storage',
    body: <p>We use your browser's local storage to keep you signed in (Supabase session) and session storage for the GitHub token. These are needed for the app to work. We don't use cookies for tracking.</p>,
  },
  {
    id: 'retention', title: 'How long we keep it',
    body: <p>Account and library data are kept until you delete them or ask us to delete your account. Cached AI summaries are tied to a specific commit and may be removed at any time. Our providers keep their own logs under their own policies.</p>,
  },
  {
    id: 'delete', title: 'Your rights and deleting your account',
    body: (
      <>
        <p>You can see and edit your profile on the Profile page, and remove repos from your library at any time. To get a copy of your data or delete your account and everything linked to it, email {mail}. We'll handle it within 30 days.</p>
        <p>You can also revoke RepoScope's access at any time from GitHub: Settings → Applications → Authorized OAuth Apps.</p>
      </>
    ),
  },
  {
    id: 'security', title: 'Security',
    body: <p>Data is sent over HTTPS. Database access is protected by row-level security, so each account can only read its own library and profile. API keys for the AI provider stay on the server and are never sent to your browser. No system is perfectly secure, but we try hard.</p>,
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
