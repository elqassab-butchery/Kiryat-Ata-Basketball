import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import type { SiteSettings } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';

/**
 * How to pay the club — the admin-editable payment_instructions setting.
 *
 * This existed already but was reachable only from inside the "pay for this
 * subscription" modal, which meant a parent who simply wanted the club's bank
 * details had to start a payment they were not making in order to read them.
 * Most of them asked on WhatsApp instead. It is now a card in its own right,
 * shown on the payments screen and on צרו קשר, so the answer is on the page
 * before anyone has to ask for it.
 *
 * Deliberately free text rather than structured bank fields: the content is
 * the club's own and changes without warning — an account moves, a payment app
 * is added — and the admin can rewrite it in Settings without waiting for a
 * deploy. Nothing here is secret; a bank account number is what you hand out
 * in order to be paid.
 */
export function PaymentInstructions({ className = 'card' }: { className?: string }) {
  const { pick } = useLocalized();

  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get<SiteSettings>('/catalog/settings'),
  });

  const instructions = settings.data?.payment_instructions;
  if (!instructions) return null;

  const title = pick(instructions, 'title');
  const body = pick(instructions, 'body');
  if (!title && !body) return null;

  return (
    <section className={className}>
      {title ? <h3>{title}</h3> : null}
      {/* pre-wrap: the admin lays this out as lines — bank, branch, account —
          and that shape is the whole readability of it. */}
      {body ? <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{body}</p> : null}
    </section>
  );
}
