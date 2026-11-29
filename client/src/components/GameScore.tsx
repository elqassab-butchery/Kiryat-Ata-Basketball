import { useTranslation } from 'react-i18next';

/**
 * A played game's result: "ניצחון 72 : 65", coloured by win, loss or draw.
 * The club's score comes first. Nothing when no score was entered.
 */
export function GameScore({ ours, theirs }: { ours?: number | null; theirs?: number | null }) {
  const { t } = useTranslation();
  if (ours == null || theirs == null) return null;
  const outcome = ours > theirs ? 'win' : ours < theirs ? 'loss' : 'draw';
  const tone = outcome === 'win' ? 'badge-green' : outcome === 'loss' ? 'badge-danger' : '';
  return (
    <span className={`badge ${tone}`} style={{ fontSize: '0.95rem', padding: '4px 10px', gap: 6 }}>
      <span>{t(`events.result.${outcome}`)}</span>
      {/* Left to right as on a scoreboard: us, then them. */}
      <strong className="num" dir="ltr">
        {ours} : {theirs}
      </strong>
    </span>
  );
}
