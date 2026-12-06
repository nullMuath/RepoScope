import { useParams } from 'react-router-dom';
import Explorer from '../components/repo/Explorer';

export default function RepoExplorer() {
  const { owner, name } = useParams();
  // key: a new repo gets a fresh explorer (no stale state between repos)
  return <Explorer key={`${owner}/${name}`} owner={owner} name={name} />;
}
