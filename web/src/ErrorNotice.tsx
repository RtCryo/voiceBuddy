/** An error in place of data that could not be loaded, with a way to try again. */
export function ErrorNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="notice notice-error" role="alert">
    <span>{message}</span>
    <button type="button" className="button button-secondary" onClick={onRetry}>Retry</button>
  </div>
}
