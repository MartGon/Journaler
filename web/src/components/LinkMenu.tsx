import { useState, type FormEvent } from "react";
import { linksItself, normalizeAddress, openableHref, type LinkRange } from "../lib/links";
import { useFloatingMenu } from "../lib/useFloatingMenu";
import { Dialog } from "./Dialog";

export interface LinkMenuTarget extends LinkRange {
  href: string;
  x: number;
  y: number;
}

/** What to do with a link, shown when it's clicked. */
export function LinkMenu({ target, onEdit, onRemove, onClose }: { target: LinkMenuTarget; onEdit: () => void; onRemove: () => void; onClose: () => void }) {
  const { ref, position } = useFloatingMenu(target, onClose, { anyKey: true });
  const href = openableHref(target.href);
  const address = target.href.replace(/^(https?:\/\/|mailto:|tel:)/, "").replace(/\/$/, "");
  return (
    <div ref={ref} className="spell-menu" role="menu" aria-label="Link" style={position}>
      <p className="spell-menu-note link-address">{address}</p>
      <hr />
      {href && (
        <a className="spell-menu-item suggestion" role="menuitem" href={href} target="_blank" rel="noopener noreferrer" onClick={onClose}>
          Open
        </a>
      )}
      <button type="button" role="menuitem" className="spell-menu-item" onClick={onEdit}>
        Edit
      </button>
      {!linksItself(target.text) && (
        <button type="button" role="menuitem" className="spell-menu-item" onClick={onRemove}>
          Remove link
        </button>
      )}
    </div>
  );
}

/** Adds or changes a link. */
export function LinkDialog({ target, onSave, onClose }: { target: LinkRange; onSave: (href: string, text: string) => void; onClose: () => void }) {
  // A selected address becomes the link's address.
  const [address, setAddress] = useState(target.href ?? (/^(https?:\/\/|www\.)\S+$/.test(target.text) ? target.text : ""));
  const [text, setText] = useState(target.text);
  const [error, setError] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const href = address === target.href ? address : normalizeAddress(address);
    if (!href) return setError(true);
    onSave(href, text.trim() ? text : address.trim());
  };

  return (
    <Dialog title={target.href === null ? "Add link" : "Edit link"} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <label>
          Address
          <input
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="example.com"
            autoFocus
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              setError(false);
            }}
          />
        </label>
        {target.plain && (
          <label>
            Text
            <input autoComplete="off" placeholder="The address itself" value={text} onChange={(e) => setText(e.target.value)} />
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            That doesn't look like a web or email address.
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button primary">
            {target.href === null ? "Add link" : "Save"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
