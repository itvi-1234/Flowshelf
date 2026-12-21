import { url } from '../lib/url.ts';

export function Wordmark() {
  return (
    <a className="wordmark" href={url('')} aria-label="shipblocks home">
      <img className="wordmark__logo wordmark__logo--dark" src={url('assets/logo-dark.svg')} alt="" width="28" height="28" />
      <img className="wordmark__logo wordmark__logo--light" src={url('assets/logo-light.svg')} alt="" width="28" height="28" />
      <span className="wordmark__word">
        ship<span className="wordmark__b">blocks</span>
      </span>
    </a>
  );
}
