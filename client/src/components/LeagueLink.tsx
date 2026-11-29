import { useTranslation } from 'react-i18next';

/**
 * A team's page on the association's site — its games and the league table.
 *
 * Only ever rendered from data the server sends to the team's own families,
 * players and coaches; the public catalogue strips the address.
 */
export function LeagueLink({ url }: { url?: string | null }) {
  const { t } = useTranslation();
  if (!url) return null;
  return (
    <a className="small" href={url} target="_blank" rel="noopener noreferrer">
      {t('common.leagueLink')} ↗
    </a>
  );
}
