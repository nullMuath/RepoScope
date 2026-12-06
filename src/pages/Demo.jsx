import Explorer from '../components/repo/Explorer';

// A real public repo, explorable without an account. Small enough for the 60 calls/hr anonymous limit.
export const DEMO_REPO = { owner: 'pmndrs', name: 'zustand' };

export default function Demo() {
  return <Explorer owner={DEMO_REPO.owner} name={DEMO_REPO.name} demo />;
}
