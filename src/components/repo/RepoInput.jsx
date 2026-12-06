import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { parseRepoInput, repoInputError } from '../../lib/validators';

/** The underlined "github.com/owner/repo" input + Scan button from the landing page. */
export default function RepoInput({ autoFocus, children, className = '' }) {
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState('');
  const navigate = useNavigate();

  const submit = (e) => {
    e.preventDefault();
    const err = repoInputError(value);
    if (err) { setMsg(err); return; }
    const { owner, name, ref } = parseRepoInput(value);
    navigate(`/repo/${owner}/${name}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`);
  };

  return (
    <form className={`scanform ${className}`} onSubmit={submit} noValidate>
      <input
        aria-label="Repository URL"
        placeholder="github.com/owner/repo"
        value={value}
        autoFocus={autoFocus}
        spellCheck={false}
        autoCapitalize="off"
        aria-invalid={Boolean(msg)}
        onChange={(e) => { setValue(e.target.value); if (msg) setMsg(''); }}
      />
      <button className="btn main" type="submit">Scan repo</button>
      {children}
      <p className="msg mono" role="status">{msg}</p>
    </form>
  );
}
