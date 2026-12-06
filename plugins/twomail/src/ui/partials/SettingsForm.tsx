export function SettingsForm({
  value,
  onChange,
  busy,
  onSubmit,
  onClose,
}: {
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
  onSubmit: () => void;
  onClose: () => void;
}) {
  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <h2>Mail settings</h2>
      <p>Allow outbound IMAP and SMTP connections only to these exact hostnames. Use one hostname per line or separate them with commas.</p>
      <fieldset disabled={busy}>
        <label>
          Allowed IMAP / SMTP hosts
          <textarea
            rows={10}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={"imap.example.com\nsmtp.example.com"}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        <p>An empty list disables all new IMAP and SMTP connections. Changes apply immediately and affect every TwoMail account in this installation.</p>
        <footer>
          <button className="primary">{busy ? "Saving…" : "Save settings"}</button>
          <button type="button" onClick={onClose}>
            Back to mail
          </button>
        </footer>
      </fieldset>
    </form>
  );
}
