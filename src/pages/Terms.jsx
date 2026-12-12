import { Link } from 'react-router-dom';
import LegalPage from '../components/layout/LegalPage';
import { SITE } from '../lib/site';

const sections = [
  {
    id: 'agree', title: 'Using RepoScope',
    body: <p>By using RepoScope you agree to these terms and to our <Link to="/privacy">privacy policy</Link>. If you don't agree, please don't use the service. RepoScope is offered for learning and personal use.</p>,
  },
  {
    id: 'account', title: 'Your account',
    body: <p>You sign in with GitHub or with email and password, and you're responsible for what happens under your account. You must be at least 13 and allowed to use GitHub. Keep your accounts secure; we never see your GitHub password.</p>,
  },
  {
    id: 'acceptable', title: 'Acceptable use',
    body: (
      <>
        <p>Please don't:</p>
        <ul>
          <li>Use RepoScope to access repositories or data you aren't allowed to see.</li>
          <li>Try to get around rate limits, scrape the service, or overload it with automated requests.</li>
          <li>Try to break, probe, or bypass the security of RepoScope or the services it uses.</li>
          <li>Use AI summaries to produce spam or anything illegal.</li>
        </ul>
        <p>You must also follow <a href="https://docs.github.com/en/site-policy/github-terms/github-terms-of-service" target="_blank" rel="noreferrer">GitHub's Terms of Service</a> when using GitHub data through RepoScope.</p>
      </>
    ),
  },
  {
    id: 'content', title: 'Code and content',
    body: <p>RepoScope shows code that belongs to its authors and is covered by each repository's own license. We don't claim any ownership of it. Displaying a repository here doesn't give you any extra rights to it.</p>,
  },
  {
    id: 'ai', title: 'AI summaries',
    body: <p>Summaries are written by an AI model and can be wrong, incomplete, or out of date. Treat them as a starting point, not as fact, and check the code itself before relying on them. There is a daily limit on how many you can request.</p>,
  },
  {
    id: 'availability', title: 'Availability',
    body: <p>RepoScope depends on GitHub, Supabase, and an AI provider. We can't promise it will always be available, and features may change or be removed. We may suspend accounts that break these terms.</p>,
  },
  {
    id: 'warranty', title: 'No warranty',
    body: <p>RepoScope is provided "as is", without warranties of any kind. To the extent the law allows, we aren't liable for any loss or damage from using it, including decisions made based on its findings or summaries.</p>,
  },
  {
    id: 'github', title: 'Not affiliated with GitHub',
    body: <p>RepoScope is an independent project. It is not affiliated with, endorsed by, or sponsored by GitHub, Inc. GitHub is a trademark of GitHub, Inc.</p>,
  },
  {
    id: 'changes', title: 'Changes and contact',
    body: <p>We may update these terms; the date at the top shows the latest version. Questions: <a href={`mailto:${SITE.contactEmail}`}>{SITE.contactEmail}</a>.</p>,
  },
];

export default function Terms() {
  return <LegalPage title="Terms of use" updated={SITE.updated} sections={sections} intro="The rules for using RepoScope, in plain words." />;
}
