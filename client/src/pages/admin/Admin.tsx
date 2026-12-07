import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { messageChannel, useAuth } from '../../context/AuthContext';
import { Page } from '../../components/Layout';
import { AdminOverview } from './Overview';
import { AdminCamps } from './Camps';
import { AdminPayroll } from './Payroll';
import { AdminHalls } from './Halls';
import { AdminGroups } from './Groups';
import { AdminChanges } from './Changes';
import { AdminEvents } from './Events';
import { AdminPrices } from './Prices';
import { AdminPeople } from './People';
import { AdminStaff } from './Staff';
import { AdminFinance } from './Finance';
import { AdminAnnouncements } from './Announcements';
import { AdminSettings } from './Settings';
import { AdminMessages } from './Messages';
import { AdminConversations } from './Conversations';
import { AdminForms } from './Forms';
import { AdminRegistrations } from './Registrations';
import { AdminHomework } from './Homework';
import { AdminFitness } from './Fitness';

/**
 * Eleven flat tabs was too many to scan. They are grouped into areas that match
 * how the club actually works — who is in it, what happens on the court, money,
 * and messages — with a second row of sub-tabs inside each.
 */
type Section = 'overview' | 'people' | 'activity' | 'money' | 'comms';

interface SubTab {
  key: string;
  labelKey: string;
  /// `go` switches the admin to another sub-tab by key — the overview's tiles use it.
  render: (go: (sub: string) => void) => JSX.Element;
}

const SECTIONS: { key: Section; labelKey: string; subs: SubTab[] }[] = [
  {
    key: 'overview',
    labelKey: 'admin.tabs.overview',
    subs: [{ key: 'overview', labelKey: 'admin.tabs.overview', render: (go) => <AdminOverview go={go} /> }],
  },
  {
    key: 'people',
    labelKey: 'admin.sections.people',
    subs: [
      { key: 'families', labelKey: 'admin.tabs.people', render: () => <AdminPeople /> },
      // Next to the families, because it is where a family comes from.
      { key: 'registrations', labelKey: 'admin.tabs.registrations', render: () => <AdminRegistrations /> },
      { key: 'forms', labelKey: 'admin.tabs.forms', render: () => <AdminForms /> },
      { key: 'staff', labelKey: 'admin.tabs.staff', render: () => <AdminStaff /> },
    ],
  },
  {
    key: 'activity',
    labelKey: 'admin.sections.activity',
    subs: [
      { key: 'groups', labelKey: 'admin.tabs.groups', render: () => <AdminGroups /> },
      { key: 'changes', labelKey: 'admin.tabs.changes', render: () => <AdminChanges /> },
      { key: 'events', labelKey: 'admin.tabs.events', render: () => <AdminEvents /> },
      { key: 'homework', labelKey: 'homework.tab', render: () => <AdminHomework /> },
      { key: 'fitness', labelKey: 'fitness.tab', render: () => <AdminFitness /> },
      { key: 'camps', labelKey: 'camps.adminTab', render: () => <AdminCamps /> },
      { key: 'halls', labelKey: 'halls.tab', render: () => <AdminHalls /> },
    ],
  },
  {
    key: 'money',
    labelKey: 'admin.sections.money',
    subs: [
      { key: 'finance', labelKey: 'admin.tabs.finance', render: () => <AdminFinance /> },
      { key: 'prices', labelKey: 'admin.tabs.prices', render: () => <AdminPrices /> },
      // Salaries are the super admin's alone — filtered out below for everyone else.
      { key: 'payroll', labelKey: 'payroll.tab', render: () => <AdminPayroll /> },
    ],
  },
  {
    key: 'comms',
    labelKey: 'admin.sections.comms',
    subs: [
      { key: 'conversations', labelKey: 'admin.tabs.conversations', render: () => <AdminConversations /> },
      { key: 'announcements', labelKey: 'admin.tabs.announcements', render: () => <AdminAnnouncements /> },
      { key: 'messages', labelKey: 'admin.tabs.messages', render: () => <AdminMessages /> },
      { key: 'settings', labelKey: 'admin.tabs.settings', render: () => <AdminSettings /> },
    ],
  },
];

export function AdminPage() {
  const { t } = useTranslation();
  const { config, isSuperAdmin } = useAuth();
  const [section, setSection] = useState<Section>('overview');
  const [sub, setSub] = useState<string>('overview');
  const [params] = useSearchParams();

  // "?view=payments" is the overview's "all receipts" link: straight to the
  // payments ledger, which the finance tab opens on when it sees it.
  useEffect(() => {
    if (params.get('view') === 'payments') {
      setSection('money');
      setSub('finance');
    }
    // A salaries link: straight to paying them.
    if (params.get('view') === 'payroll') {
      setSection('money');
      setSub('payroll');
    }
  }, [params]);

  /*
   * How many families are waiting.
   *
   * A sign-up is the one thing here that arrives on its own and goes stale
   * if nobody looks: the family is sitting at a waiting screen. Email goes out
   * when it happens, but neither is the admin panel, and a
   * message that was missed leaves no trace. The count does.
   *
   * Polled rather than pushed — this is a small club, and a minute of
   * staleness on a request that will be answered in a day is nothing.
   */
  const pending = useQuery({
    queryKey: ['admin-registrations-pending'],
    queryFn: () => api.get<{ pending: number }>('/admin/registrations', { status: 'PENDING' }),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  const pendingCount = pending.data?.pending ?? 0;

  // Two-way conversations exist only on WhatsApp; over email, parents answer
  // to the club's mailbox and there is no thread to show here.
  const base = isSuperAdmin
    ? SECTIONS
    : SECTIONS.map((s) => ({ ...s, subs: s.subs.filter((sub) => sub.key !== 'payroll') }));
  const sections =
    messageChannel(config) === 'email'
      ? base.map((s) => ({ ...s, subs: s.subs.filter((sub) => sub.key !== 'conversations') }))
      : base;

  const current = sections.find((s) => s.key === section) ?? sections[0];
  const activeSub = current.subs.find((s) => s.key === sub) ?? current.subs[0];

  return (
    <Page title={t('admin.title')}>
      <div className="tabs">
        {sections.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`tab${section === item.key ? ' active' : ''}`}
            onClick={() => {
              setSection(item.key);
              // Land on the first sub-tab of whatever section was picked.
              setSub(item.subs[0].key);
            }}
          >
            {t(item.labelKey)}
            {/* The waiting families follow their section, so the count is
                visible from whichever tab the admin happens to be on. */}
            {item.key === 'people' && pendingCount > 0 ? <span className="tab-count">{pendingCount}</span> : null}
          </button>
        ))}
      </div>

      {/* A single-entry section needs no second row. */}
      {current.subs.length > 1 ? (
        <div className="subtabs">
          {current.subs.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`subtab${activeSub.key === item.key ? ' active' : ''}`}
              onClick={() => setSub(item.key)}
            >
              {t(item.labelKey)}
              {item.key === 'registrations' && pendingCount > 0 ? (
                <span className="tab-count">{pendingCount}</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      {activeSub.render((key) => {
        const target = sections.find((s) => s.subs.some((x) => x.key === key));
        if (!target) return;
        setSection(target.key);
        setSub(key);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      })}
    </Page>
  );
}
