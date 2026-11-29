/**
 * The club crest at the head of a form.
 *
 * Shown at the top of anything a family signs. These forms are the club's
 * paperwork rather than the app's: a parent filling in a health declaration or
 * a registration is signing something that goes to the club, and it should look
 * like it from the first line.
 *
 * Served from /public rather than imported, so the image stays out of the
 * JavaScript bundle and the browser caches it on its own.
 */
export function FormLetterhead({ compact = false }: { compact?: boolean }) {
  const height = compact ? 56 : 76;

  return (
    <div className="form-letterhead">
      {/* alt is empty on purpose: the club's name is already in the heading
          beside this, and a screen reader does not need it twice. */}
      <img src="/kiryat-ata-logo.png" alt="" style={{ height }} />
    </div>
  );
}
