import { url } from '../lib/url.ts';

export function Wordmark() {
  return (
    <a className="wordmark" href={url('')} aria-label="flowshelf home">
      <img className="wordmark__logo wordmark__logo--dark" src={url('assets/logo-dark.svg')} alt="" width="28" height="28" />
      <img className="wordmark__logo wordmark__logo--light" src={url('assets/logo-light.svg')} alt="" width="28" height="28" />
      <span className="wordmark__word">
        flow<span className="wordmark__b">shelf</span>
      </span>
    </a>
  );
}
