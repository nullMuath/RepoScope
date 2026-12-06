import { useEffect } from 'react';

export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · RepoScope` : 'RepoScope: see through your code';
  }, [title]);
}
