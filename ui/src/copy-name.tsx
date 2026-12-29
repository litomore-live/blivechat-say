import {useEffect, useState} from 'react';
import {Check, Copy} from 'lucide-react';
import {useMessages} from './i18n';

export function CopyName({name}: {name: string}) {
  const t = useMessages();
  return <CopyButton text={name} label={t.copyName(name)} confirmation={t.nameCopied} />;
}

export function CopyButton({text, label, confirmation}: {text: string; label: string; confirmation: string}) {
  const t = useMessages();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      window.prompt(t.copyManually, text);
    }
  }

  return <button type="button" className="copy-name" title={copied ? confirmation : label}
    aria-label={label} onClick={copy}>
    {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    <span role="status" className="sr-only">{copied ? confirmation : ''}</span>
  </button>;
}
