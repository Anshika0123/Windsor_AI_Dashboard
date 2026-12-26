
import { useEffect, useMemo, useState } from 'react';
import {
  Activity, RefreshCw, Search, AlertCircle, CheckCircle2,
  Database, MessageCircle, Heart, Share2, Eye, ExternalLink,
  LayoutDashboard, BarChart3, FileText, CalendarDays,
  Users, ShieldCheck, Settings, Menu, X, Clock3,
  Filter, ArrowUpRight, Download
} from 'lucide-react';
import './App.css';
import PostComposer from './PostComposer.jsx';

const API = (
  import.meta.env.VITE_API_BASE_URL ||
  'http://127.0.0.1:5000/api'
).replace(/\/$/, '');

const platforms = [
  {
    id: 'instagram',
    name: 'Instagram',
    short: 'IG',
    color: '#D9468D',
    datasource: 'instagram'
  },
  {
    id: 'facebook',
    name: 'Facebook',
    short: 'FB',
    color: '#3984EE',
    datasource: 'facebook_organic'
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    short: 'IN',
    color: '#1686C9',
    datasource: 'linkedin_organic'
  }
];

const navigation = [
  { label: 'Overview', icon: LayoutDashboard, group: 'WORKSPACE' },
  { label: 'Social Accounts', icon: Database, group: 'WORKSPACE' },
  { label: 'Analytics', icon: BarChart3, group: 'WORKSPACE' },
  { label: 'Posts Management', icon: FileText, group: 'PUBLISHING' },
  { label: 'Comments Management', icon: MessageCircle, group: 'PUBLISHING' },
  { label: 'Content Calendar', icon: CalendarDays, group: 'PUBLISHING' },
  { label: 'Reports', icon: Activity, group: 'MANAGEMENT' },
  { label: 'Customers', icon: Users, group: 'MANAGEMENT' },
  { label: 'Admin Panel', icon: ShieldCheck, group: 'MANAGEMENT' },
  { label: 'Settings', icon: Settings, group: 'MANAGEMENT' }
];

const emptyCalendarForm = {
  title: '',
  caption: '',
  platform: 'instagram',
  scheduled_at: '',
  status: 'draft'
};

const emptyCustomerForm = {
  name: '',
  email: '',
  company: '',
  notes: '',
  status: 'active'
};

const pretty = key =>
  String(key).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

function findMetric(rows, terms) {
  const keys = [...new Set(rows.flatMap(row => Object.keys(row || {})))];

  return keys.find(key =>
    terms.some(term => key.toLowerCase().includes(term))
  );
}

function calculateMetric(rows, terms) {
  if (!rows.length) return null;

  const key = findMetric(rows, terms);
  if (!key) return null;

  const values = rows
    .map(row => row[key])
    .filter(value =>
      value !== null &&
      value !== undefined &&
      value !== ''
    )
    .map(Number)
    .filter(Number.isFinite);

  return values.length
    ? values.reduce((sum, value) => sum + value, 0)
    : null;
}

function formatNumber(value) {
  return value === null || value === undefined
    ? 'N/A'
    : Number(value).toLocaleString('en-IN');
}

function downloadCSV(rows, filename = 'control-system-live-data.csv') {
  if (!rows.length) return;

  const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];

  const escape = value =>
    `"${String(value ?? '').replace(/"/g, '""')}"`;

  const csv = [
    keys.map(escape).join(','),
    ...rows.map(row =>
      keys.map(key =>
        escape(
          typeof row[key] === 'object'
            ? JSON.stringify(row[key])
            : row[key]
        )
      ).join(',')
    )
  ].join('\n');

  const blob = new Blob([csv], {
    type: 'text/csv;charset=utf-8;'
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = filename;
  link.click();

  URL.revokeObjectURL(url);
}

function App() {
  // ----------------------------------------
  // WINDSOR SOCIAL DATA STATE
  // ----------------------------------------

  const [accounts, setAccounts] = useState([]);
  const [platform, setPlatform] = useState('instagram');
  const [accountId, setAccountId] = useState('');
  const [datePreset, setDatePreset] = useState('last_30d');

  const [rows, setRows] = useState([]);
  const [posts, setPosts] = useState([]);
  const [analyticsRows, setAnalyticsRows] = useState([]);
  const [apiComments, setApiComments] = useState([]);
  const [summary, setSummary] = useState(null);
  const [fields, setFields] = useState([]);
  const [search, setSearch] = useState('');
  const [overviewTab, setOverviewTab] = useState('all');

  const [activePage, setActivePage] = useState('Overview');

  const [loading, setLoading] = useState(false);
  const [accountLoading, setAccountLoading] = useState(true);

  const [error, setError] = useState('');
  const [status, setStatus] = useState('Connecting to backend...');

  const [sidebarOpen, setSidebarOpen] = useState(false);

  // ----------------------------------------
  // MANAGEMENT MODULE STATE
  // ----------------------------------------

  const [calendarPosts, setCalendarPosts] = useState([]);
  const [customers, setCustomers] = useState([]);

  const [adminSummary, setAdminSummary] = useState({});
  const [appSettings, setAppSettings] = useState({});

  const [moduleLoading, setModuleLoading] = useState(false);
  const [moduleMessage, setModuleMessage] = useState('');
  const [moduleError, setModuleError] = useState('');

  const [calendarForm, setCalendarForm] = useState(emptyCalendarForm);
  const [customerForm, setCustomerForm] = useState(emptyCustomerForm);

  const [editingCalendarId, setEditingCalendarId] = useState(null);
  const [editingCustomerId, setEditingCustomerId] = useState(null);

  // ----------------------------------------
  // DERIVED DATA
  // ----------------------------------------

  const selectedPlatform = platforms.find(
    item => item.id === platform
  ) || platforms[0];

  function platformDatasource(targetPlatform = platform) {
    const match = platforms.find(item => item.id === targetPlatform);
    return match ? match.datasource : targetPlatform;
  }

  const currentAccounts = accounts.filter(account =>
    String(account.datasource || '').toLowerCase() ===
    platformDatasource(platform)
  );

  const filteredRows = useMemo(() =>
    rows.filter(row =>
      JSON.stringify(row).toLowerCase().includes(search.toLowerCase())
    ),
    [rows, search]
  );

  const metrics = useMemo(() => [
    {
      label: 'Likes / Reactions',
      value: summary?.likes ?? calculateMetric(rows, [
        'media_like_count',
        'post_reactions_total',
        'like_count',
        'likes',
        'reactions'
      ]),
      icon: Heart,
      color: 'pink'
    },
    {
      label: 'Comments',
      value: summary?.comments ?? calculateMetric(rows, [
        'media_comments_count',
        'post_comments_total',
        'comment_count',
        'comments',
        'post_activity_by_action_type_comment'
      ]),
      icon: MessageCircle,
      color: 'blue'
    },
    {
      label: 'Shares / Reposts',
      value: summary?.shares ?? calculateMetric(rows, [
        'media_shares',
        'share_count',
        'shares',
        'reposts',
        'post_activity_by_action_type_share'
      ]),
      icon: Share2,
      color: 'purple'
    },
    {
      label: 'Reach / Impressions',
      value: summary?.reach_impressions ?? calculateMetric(rows, [
        'media_reach',
        'impressions',
        'reach'
      ]),
      icon: Eye,
      color: 'green'
    }
  ], [rows, summary]);

  // ----------------------------------------
  // COMMON API FUNCTION
  // ----------------------------------------

  async function apiRequest(path, options = {}) {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });

    let body;

    try {
      body = await response.json();
    } catch {
      throw new Error('Backend returned an invalid response.');
    }

    if (!response.ok || body.success === false) {
      throw new Error(
        body.details ||
        body.error ||
        body.message ||
        `Request failed (${response.status})`
      );
    }

    return body;
  }

  // ----------------------------------------
  // WINDSOR ACCOUNTS
  // ----------------------------------------

  function selectPlatform(nextPlatform) {
    const ds = platformDatasource(nextPlatform);
    const matching = accounts.find(account =>
      String(account.datasource || '').toLowerCase() === ds
    );
    setPlatform(nextPlatform);
    setAccountId(
      matching
        ? String(matching.account_id || matching.id || '')
        : ''
    );
  }

  async function loadAccounts(forceRefresh = false) {
    setAccountLoading(true);
    setError('');

    try {
      const suffix = forceRefresh ? '?refresh=1' : '';
      const body = await apiRequest(`/accounts${suffix}`);

      const list = Array.isArray(body.accounts)
        ? body.accounts
        : [];

      setAccounts(list);

      setStatus(
        list.length
          ? `${list.length} connected Windsor account(s) found`
          : 'Backend connected, but no connected accounts were returned'
      );

      const matching = list.find(account =>
        String(account.datasource || '').toLowerCase() ===
        platformDatasource()
      );

      setAccountId(
        matching
          ? String(matching.account_id || matching.id || '')
          : ''
      );

    } catch (err) {
      setError(err.message);
      setStatus('Backend connection failed');
      setAccounts([]);
      setAccountId('');
    } finally {
      setAccountLoading(false);
    }
  }

  // ----------------------------------------
  // WINDSOR SOCIAL DATA
  // ----------------------------------------

  async function loadData(forceRefresh = false) {
    setLoading(true);
    setError('');

    try {
      const query = new URLSearchParams({
        date_preset: datePreset
      });

      if (accountId) {
        query.set('account_id', accountId);
      }

      if (forceRefresh) {
        query.set('refresh', '1');
      }

      const dataResponse = await fetch(`${API}/data/${platform}?${query}`);
      const dataBody = await dataResponse.json();

      if (!dataResponse.ok) {
        throw new Error(
          dataBody.details ||
          dataBody.error ||
          'Social data request failed'
        );
      }

      const actualRows = Array.isArray(dataBody.records)
        ? dataBody.records
        : Array.isArray(dataBody.rows)
          ? dataBody.rows
          : [];

      setRows(actualRows);
      setPosts(Array.isArray(dataBody.posts) ? dataBody.posts : []);
      setAnalyticsRows(Array.isArray(dataBody.analytics) ? dataBody.analytics : []);
      setApiComments(Array.isArray(dataBody.comments) ? dataBody.comments : []);
      setSummary(dataBody.summary || null);

      setFields(
        Array.isArray(dataBody.fields)
          ? dataBody.fields
          : Array.isArray(dataBody.requested_fields)
            ? dataBody.requested_fields
            : []
      );

      setStatus(
        `Live Windsor API response received · ${actualRows.length} record(s)`
      );

    } catch (err) {
      setRows([]);
      setPosts([]);
      setAnalyticsRows([]);
      setApiComments([]);
      setSummary(null);
      setFields([]);
      setError(err.message);
      setStatus('Unable to retrieve live data');
    } finally {
      setLoading(false);
    }
  }

  // ----------------------------------------
  // CALENDAR API
  // ----------------------------------------

  async function loadCalendar() {
    const body = await apiRequest('/calendar');
    setCalendarPosts(
      Array.isArray(body.posts) ? body.posts : []
    );
  }

  async function saveCalendarPost(event) {
    event.preventDefault();

    setModuleMessage('');
    setModuleError('');

    try {
      const path = editingCalendarId
        ? `/calendar/${editingCalendarId}`
        : '/calendar';

      await apiRequest(path, {
        method: editingCalendarId ? 'PUT' : 'POST',
        body: JSON.stringify(calendarForm)
      });

      setCalendarForm({ ...emptyCalendarForm });
      setEditingCalendarId(null);

      await loadCalendar();

      setModuleMessage('Calendar entry saved successfully.');

    } catch (err) {
      setModuleError(err.message);
    }
  }

  function editCalendarPost(post) {
    setEditingCalendarId(post.id);

    setCalendarForm({
      title: post.title || '',
      caption: post.caption || '',
      platform: post.platform || 'instagram',
      scheduled_at: String(post.scheduled_at || '').slice(0, 16),
      status: post.status || 'draft'
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function deleteCalendarPost(id) {
    if (!window.confirm('Are you sure you want to delete this calendar entry?')) {
      return;
    }

    setModuleMessage('');
    setModuleError('');

    try {
      await apiRequest(`/calendar/${id}`, {
        method: 'DELETE'
      });

      await loadCalendar();

      if (editingCalendarId === id) {
        setEditingCalendarId(null);
        setCalendarForm({ ...emptyCalendarForm });
      }

      setModuleMessage('Calendar entry deleted successfully.');

    } catch (err) {
      setModuleError(err.message);
    }
  }

  // ----------------------------------------
  // CUSTOMERS API
  // ----------------------------------------

  async function loadCustomers() {
    const body = await apiRequest('/customers');

    setCustomers(
      Array.isArray(body.customers)
        ? body.customers
        : []
    );
  }

  async function saveCustomer(event) {
    event.preventDefault();

    setModuleMessage('');
    setModuleError('');

    try {
      const path = editingCustomerId
        ? `/customers/${editingCustomerId}`
        : '/customers';

      await apiRequest(path, {
        method: editingCustomerId ? 'PUT' : 'POST',
        body: JSON.stringify(customerForm)
      });

      setCustomerForm({ ...emptyCustomerForm });
      setEditingCustomerId(null);

      await loadCustomers();

      setModuleMessage('Customer saved successfully.');

    } catch (err) {
      setModuleError(err.message);
    }
  }

  function editCustomer(customer) {
    setEditingCustomerId(customer.id);

    setCustomerForm({
      name: customer.name || '',
      email: customer.email || '',
      company: customer.company || '',
      notes: customer.notes || '',
      status: customer.status || 'active'
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function deleteCustomer(id) {
    if (!window.confirm('Are you sure you want to delete this customer?')) {
      return;
    }

    setModuleMessage('');
    setModuleError('');

    try {
      await apiRequest(`/customers/${id}`, {
        method: 'DELETE'
      });

      await loadCustomers();

      if (editingCustomerId === id) {
        setEditingCustomerId(null);
        setCustomerForm({ ...emptyCustomerForm });
      }

      setModuleMessage('Customer deleted successfully.');

    } catch (err) {
      setModuleError(err.message);
    }
  }

  // ----------------------------------------
  // ADMIN SUMMARY API
  // ----------------------------------------

  async function loadAdminSummary() {
    const body = await apiRequest('/admin/summary');

    setAdminSummary(body.summary || {});

    return body.security_note || '';
  }

  // ----------------------------------------
  // SETTINGS API
  // ----------------------------------------

  async function loadSettings() {
    const body = await apiRequest('/settings');

    setAppSettings(body.settings || {});
  }

  async function saveSettings(event) {
    event.preventDefault();

    setModuleMessage('');
    setModuleError('');

    try {
      await apiRequest('/settings', {
        method: 'PUT',
        body: JSON.stringify(appSettings)
      });

      setModuleMessage('Settings saved successfully.');

    } catch (err) {
      setModuleError(err.message);
    }
  }

  // ----------------------------------------
  // LOAD MANAGEMENT MODULES
  // ----------------------------------------

  async function loadManagementModule() {
    setModuleLoading(true);
    setModuleMessage('');
    setModuleError('');

    try {
      if (activePage === 'Content Calendar') {
        await loadCalendar();
      }

      if (activePage === 'Customers') {
        await loadCustomers();
      }

      if (activePage === 'Admin Panel') {
        const securityNote = await loadAdminSummary();

        if (securityNote) {
          setModuleMessage(securityNote);
        }
      }

      if (activePage === 'Settings') {
        await loadSettings();
      }

    } catch (err) {
      setModuleError(err.message);
    } finally {
      setModuleLoading(false);
    }
  }

  // ----------------------------------------
  // EFFECTS
  // ----------------------------------------

  useEffect(() => {
    loadAccounts();
  }, []);

  useEffect(() => {
    if (accounts.length) {
      const matching = accounts.find(account =>
        String(account.datasource || '').toLowerCase() ===
        platformDatasource()
      );

      setAccountId(
        matching
          ? String(matching.account_id || matching.id || '')
          : ''
      );
    } else {
      setAccountId('');
    }
  }, [platform, accounts]);

  useEffect(() => {
    if (!accountLoading) {
      if (
        accountId &&
        currentAccounts.length > 0 &&
        !currentAccounts.some(
          acc => String(acc.account_id || acc.id || '') === String(accountId)
        )
      ) {
        return;
      }
      loadData();
    }
  }, [platform, accountId, datePreset, accountLoading]);

  useEffect(() => {
    if (
      [
        'Content Calendar',
        'Customers',
        'Admin Panel',
        'Settings'
      ].includes(activePage)
    ) {
      loadManagementModule();
    }
  }, [activePage]);

  // ----------------------------------------
  // FILTER POST RECORDS
  // ----------------------------------------

  const sortedLiveRows = useMemo(() => {
    const scoreRow = row => {
      let score = 0;
      if (row.post_id || row.media_id || row.share_id || row.ugc_post_id) score += 100;
      if (row.comment_id || row.comment_text) score += 80;
      for (const [k, v] of Object.entries(row)) {
        if (k === '_account' || k === '_windsor_level' || k === 'date' || k === 'account_id' || k === 'account_name' || k === 'username' || k === 'name') continue;
        if (v !== null && v !== undefined && v !== '' && v !== 0 && v !== 0.0) {
          score += 1;
        }
      }
      return score;
    };

    return [...filteredRows].sort((a, b) => {
      const diff = scoreRow(b) - scoreRow(a);
      if (diff !== 0) return diff;
      const dateA = String(a.post_created_time || a.created_time || a.timestamp || a.date || '');
      const dateB = String(b.post_created_time || b.created_time || b.timestamp || b.date || '');
      return dateB.localeCompare(dateA);
    });
  }, [filteredRows]);

  const postRows = useMemo(() => {
    const base = posts.length
      ? posts
      : filteredRows.filter(row => {
          const hasValue = keys => keys.some(key =>
            row[key] !== null &&
            row[key] !== undefined &&
            String(row[key]).trim() !== ''
          );
          return hasValue([
            'media_id', 'post_id', 'share_id', 'ugc_post_id',
            'permalink_url', 'media_permalink', 'share_url'
          ]);
        });

    if (!search.trim()) return base;
    const term = search.toLowerCase();
    return base.filter(item =>
      JSON.stringify(item).toLowerCase().includes(term)
    );
  }, [posts, filteredRows, search]);

  const filteredAnalyticsRows = useMemo(() => {
    const base = analyticsRows.length ? analyticsRows : filteredRows;
    if (!search.trim()) return base;
    const term = search.toLowerCase();
    return base.filter(row =>
      JSON.stringify(row).toLowerCase().includes(term)
    );
  }, [analyticsRows, filteredRows, search]);

  // ----------------------------------------
  // FILTER COMMENT RECORDS
  // ----------------------------------------

  const commentRows = useMemo(() => {
    const base = apiComments.length
      ? apiComments
      : filteredRows.filter(row =>
          Object.keys(row).some(key =>
            /comment_text|comment_message|commenter_name|comment_author/i.test(key) &&
            row[key] !== null &&
            row[key] !== undefined &&
            String(row[key]).trim() !== ''
          )
        );
    if (!search.trim()) return base;
    const term = search.toLowerCase();
    return base.filter(row =>
      JSON.stringify(row).toLowerCase().includes(term)
    );
  }, [apiComments, filteredRows, search]);

  // ----------------------------------------
  // TABLE RENDERING
  // ----------------------------------------

  function renderTable(data) {
    if (loading) {
      return (
        <div className="empty-state">
          Fetching live Windsor data...
        </div>
      );
    }

    if (!data.length) {
      return (
        <div className="empty-state">
          <Database size={30}/>
          <h3>No matching records returned</h3>
          <p>
            Windsor.ai did not return records for this view and selection.
            Try another date range or account.
          </p>
        </div>
      );
    }

    const keys = [
      ...new Set(data.flatMap(row => Object.keys(row)))
    ];

    return (
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {keys.map(key => (
                <th key={key}>
                  {key === '_account'
                    ? 'Account'
                    : key === '_windsor_level'
                      ? 'Windsor Level'
                      : pretty(key)}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {data.map((row, index) => (
              <tr key={index}>
                {keys.map(key => {
                  const cell = row[key];

                  if (key === '_account' && cell && typeof cell === 'object') {
                    return (
                      <td key={key}>
                        {cell.account_name || cell.account_id || 'N/A'}
                      </td>
                    );
                  }

                  if (key === '_windsor_level' && cell) {
                    return (
                      <td key={key}>
                        <span className="post-badge">{String(cell)}</span>
                      </td>
                    );
                  }

                  const stringValue =
                    typeof cell === 'object' && cell !== null
                      ? JSON.stringify(cell)
                      : String(cell ?? 'N/A');

                  return (
                    <td key={key}>
                      {stringValue.length > 180
                        ? `${stringValue.slice(0, 180)}...`
                        : stringValue}

                      {typeof cell === 'string' &&
                        /^https?:\/\//.test(cell) && (
                          <a
                            className="external-link"
                            href={cell}
                            target="_blank"
                            rel="noreferrer"
                            aria-label="Open link"
                          >
                            <ExternalLink size={14}/>
                          </a>
                        )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // ----------------------------------------
  // PAGE CONTENT
  // ----------------------------------------

  function pageContent() {
    switch (activePage) {

      case 'Overview':
      case 'Analytics':
        return (
          <>
            <section className="metric-grid">
              {metrics.map(metric => {
                const Icon = metric.icon;

                return (
                  <article
                    className="metric-card"
                    key={metric.label}
                  >
                    <div className="metric-top">
                      <span>{metric.label}</span>

                      <span className={`metric-icon ${metric.color}`}>
                        <Icon size={19}/>
                      </span>
                    </div>

                    <strong>{formatNumber(metric.value)}</strong>

                    <small>
                      {metric.value === null
                        ? 'Field not available in returned data'
                        : 'Calculated from actual returned rows'}
                    </small>
                  </article>
                );
              })}
            </section>

            <section className="data-panel">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">
                    {activePage === 'Overview'
                      ? 'LIVE API RECORDS'
                      : 'DAILY ANALYTICS RECORDS'}
                  </span>

                  <h2>
                    {activePage === 'Overview'
                      ? 'Recent account records'
                      : 'Analytics data'}
                  </h2>

                  <p>
                    {activePage === 'Overview'
                      ? `${sortedLiveRows.length} live record(s) · ${postRows.length} post(s) · ${filteredAnalyticsRows.length} analytics row(s)`
                      : `${filteredAnalyticsRows.length} daily analytics record(s) returned by Windsor.ai`}
                  </p>
                </div>

                <div className="panel-actions">
                  <div className="search-box">
                    <Search size={16}/>

                    <input
                      value={search}
                      onChange={event => setSearch(event.target.value)}
                      placeholder="Search real records..."
                    />
                  </div>

                  <button
                    className="icon-button"
                    onClick={() => {
                      const exportRows = activePage === 'Overview'
                        ? (overviewTab === 'posts'
                            ? postRows
                            : overviewTab === 'analytics'
                              ? filteredAnalyticsRows
                              : overviewTab === 'comments'
                                ? commentRows
                                : sortedLiveRows)
                        : filteredAnalyticsRows;
                      downloadCSV(exportRows);
                    }}
                    disabled={
                      activePage === 'Overview'
                        ? !sortedLiveRows.length
                        : !filteredAnalyticsRows.length
                    }
                    title="Export CSV"
                  >
                    <Download size={17}/>
                  </button>
                </div>
              </div>

              {activePage === 'Overview' && (
                <div className="overview-tabs">
                  {[
                    ['all', `All Live Records (${sortedLiveRows.length})`],
                    ['posts', `Posts (${postRows.length})`],
                    ['analytics', `Daily Analytics (${filteredAnalyticsRows.length})`],
                    ['comments', `Comments (${commentRows.length})`]
                  ].map(([tabKey, tabLabel]) => (
                    <button
                      key={tabKey}
                      type="button"
                      className={`tab-pill ${overviewTab === tabKey ? 'active' : ''}`}
                      onClick={() => setOverviewTab(tabKey)}
                    >
                      {tabLabel}
                    </button>
                  ))}
                </div>
              )}

              {summary?.account_media_count &&
                summary.account_media_count > postRows.length && (
                  <p className="honest-note">
                    Account reports {summary.account_media_count} total published posts,
                    while Windsor.ai API currently returned {postRows.length} synced post(s).
                  </p>
                )}

              {activePage === 'Overview'
                ? renderTable(
                    overviewTab === 'posts'
                      ? postRows
                      : overviewTab === 'analytics'
                        ? filteredAnalyticsRows
                        : overviewTab === 'comments'
                          ? commentRows
                          : sortedLiveRows
                  )
                : renderTable(filteredAnalyticsRows)}
            </section>
          </>
        );

      case 'Social Accounts':
        return (
          <section className="data-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">CONNECTED SOURCES</span>
                <h2>Social media accounts</h2>
                <p>Accounts returned by your Windsor.ai backend</p>
              </div>

              <button
                className="secondary-button"
                onClick={loadAccounts}
              >
                <RefreshCw size={15}/> Refresh accounts
              </button>
            </div>

            <div className="account-grid">
              {platforms.map(item => {
                const list = accounts.filter(account =>
                  String(account.datasource || '').toLowerCase() ===
                  item.datasource
                );

                return (
                  <article className="account-card" key={item.id}>
                    <div
                      className="platform-avatar"
                      style={{ '--platform-color': item.color }}
                    >
                      {item.short}
                    </div>

                    <h3>{item.name}</h3>
                    <p>{list.length} account(s) returned</p>

                    {list.length
                      ? list.map((account, index) => (
                          <div className="account-record" key={index}>
                            <CheckCircle2 size={15}/>
                            <span>
                              {account.account_name ||
                                account.name ||
                                account.account_id}
                            </span>
                          </div>
                        ))
                      : (
                        <div className="unavailable">
                          No account returned
                        </div>
                      )}

                    <button
                      className="text-button"
                      onClick={() => {
                        selectPlatform(item.id);
                        setActivePage('Overview');
                      }}
                    >
                      View live data <ArrowUpRight size={14}/>
                    </button>
                  </article>
                );
              })}
            </div>
          </section>
        );

      case 'Posts Management':
        return (
          <>
            <PostComposer />
            <section className="data-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">PUBLISHED CONTENT</span>
                <h2>Post records ({postRows.length})</h2>
                <p>
                  Normalized posts with preview images, engagement counts, and direct links
                </p>
              </div>

              <div className="panel-actions">
                <div className="search-box">
                  <Search size={16}/>
                  <input
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                    placeholder="Search posts..."
                  />
                </div>

                <button
                  className="icon-button"
                  onClick={() => downloadCSV(postRows, 'windsor-posts.csv')}
                  disabled={!postRows.length}
                  title="Export Posts CSV"
                >
                  <Download size={17}/>
                </button>
              </div>
            </div>

            {summary?.account_media_count &&
              summary.account_media_count > postRows.length && (
                <p className="honest-note">
                  Instagram reports {summary.account_media_count} total published posts,
                  but Windsor.ai currently synced {postRows.length} post(s) in its media endpoint.
                </p>
              )}

            {loading ? (
              <div className="empty-state">Fetching live Windsor data...</div>
            ) : !postRows.length ? (
              <p className="honest-note">
                Post-level records are not currently available in this API
                response. No sample posts are being inserted.
              </p>
            ) : (
              <div className="posts-grid">
                {postRows.map((post, idx) => {
                  const proxyUrl = post.image_url
                    ? `${API}/media-proxy?url=${encodeURIComponent(post.image_url)}`
                    : null;

                  return (
                    <article className="post-card" key={post.id || idx}>
                      {proxyUrl ? (
                        <div className="post-thumb-wrap">
                          <img
                            className="post-thumb"
                            src={proxyUrl}
                            alt={post.text ? post.text.slice(0, 60) : 'Post media'}
                            loading="lazy"
                            onError={event => {
                              event.currentTarget.style.display = 'none';
                            }}
                          />
                        </div>
                      ) : (
                        <div className="post-thumb-fallback">
                          <FileText size={24}/>
                          <span>No preview image</span>
                        </div>
                      )}

                      <div className="post-card-body">
                        <div className="post-meta">
                          <span className="post-badge">{post.media_type || 'post'}</span>
                          <span>
                            {post.created_at
                              ? String(post.created_at).slice(0, 10)
                              : 'Unknown date'}
                          </span>
                        </div>

                        <p className="post-caption">
                          {post.text || '(No caption / text)'}
                        </p>

                        <div className="post-id-line">
                          ID: <code>{post.id || 'N/A'}</code>
                        </div>

                        <div className="post-stats">
                          <span><Heart size={13}/> {formatNumber(post.likes ?? 0)}</span>
                          <span><MessageCircle size={13}/> {formatNumber(post.comments ?? 0)}</span>
                          <span><Share2 size={13}/> {formatNumber(post.shares ?? 0)}</span>
                          <span>
                            <Eye size={13}/> {formatNumber(post.impressions ?? post.reach)}
                          </span>
                        </div>

                        {post.permalink && (
                          <a
                            className="text-button"
                            href={post.permalink}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open Post <ExternalLink size={13}/>
                          </a>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
          </>
        );

      case 'Comments Management':
        return (
          <section className="data-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">COMMUNITY ACTIVITY</span>
                <h2>Comment records ({commentRows.length})</h2>
                <p>
                  Only actual comment text or author fields are shown
                </p>
              </div>

              <div className="panel-actions">
                <div className="search-box">
                  <Search size={16}/>
                  <input
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                    placeholder="Search comments..."
                  />
                </div>

                <button
                  className="icon-button"
                  onClick={() => downloadCSV(commentRows, 'windsor-comments.csv')}
                  disabled={!commentRows.length}
                  title="Export Comments CSV"
                >
                  <Download size={17}/>
                </button>
              </div>
            </div>

            {renderTable(commentRows)}

            {!commentRows.length && !loading && (
              <p className="honest-note">
                Comment text or commenter details were not returned by
                the connected API. Engagement counts are not individual
                comments.
              </p>
            )}
          </section>
        );

      case 'Reports':
        return (
          <section className="data-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">DATA EXPORT</span>
                <h2>Live data reports</h2>
                <p>
                  Export only records received from Windsor.ai
                </p>
              </div>
            </div>

            <div className="report-grid">
              <div className="report-card">
                <FileText size={30}/>
                <div>
                  <h3>All Live Records</h3>
                  <p>{rows.length} total records returned by Windsor.ai</p>
                </div>
                <button
                  className="primary-button"
                  disabled={!rows.length}
                  onClick={() => downloadCSV(rows, `${platform}-all-records.csv`)}
                >
                  <Download size={16}/> Export CSV
                </button>
              </div>

              <div className="report-card">
                <FileText size={30}/>
                <div>
                  <h3>Normalized Posts</h3>
                  <p>{postRows.length} post record(s) with likes, comments & links</p>
                </div>
                <button
                  className="secondary-button"
                  disabled={!postRows.length}
                  onClick={() => downloadCSV(postRows, `${platform}-posts.csv`)}
                >
                  <Download size={16}/> Export Posts
                </button>
              </div>

              <div className="report-card">
                <BarChart3 size={30}/>
                <div>
                  <h3>Daily Analytics</h3>
                  <p>{filteredAnalyticsRows.length} daily analytics row(s)</p>
                </div>
                <button
                  className="secondary-button"
                  disabled={!filteredAnalyticsRows.length}
                  onClick={() => downloadCSV(filteredAnalyticsRows, `${platform}-analytics.csv`)}
                >
                  <Download size={16}/> Export Analytics
                </button>
              </div>
            </div>
          </section>
        );

      // ------------------------------------
      // CONTENT CALENDAR
      // ------------------------------------

      case 'Content Calendar':
        return (
          <section className="data-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">PUBLISHING WORKSPACE</span>
                <h2>Content Calendar</h2>
                <p>
                  Manage locally saved content plans. Saving an entry does
                  not publish it to a social platform.
                </p>
              </div>

              <button
                className="secondary-button"
                onClick={loadManagementModule}
                disabled={moduleLoading}
              >
                <RefreshCw size={15}/> Refresh
              </button>
            </div>

            <form
              onSubmit={saveCalendarPost}
              className="management-form"
            >
              <h3>
                {editingCalendarId
                  ? 'Edit calendar entry'
                  : 'Add calendar entry'}
              </h3>

              <input
                required
                placeholder="Post title"
                value={calendarForm.title}
                onChange={event =>
                  setCalendarForm({
                    ...calendarForm,
                    title: event.target.value
                  })
                }
              />

              <textarea
                placeholder="Caption / content"
                value={calendarForm.caption}
                onChange={event =>
                  setCalendarForm({
                    ...calendarForm,
                    caption: event.target.value
                  })
                }
              />

              <label>Social platform</label>

              <select
                value={calendarForm.platform}
                onChange={event =>
                  setCalendarForm({
                    ...calendarForm,
                    platform: event.target.value
                  })
                }
              >
                <option value="instagram">Instagram</option>
                <option value="facebook">Facebook</option>
                <option value="linkedin">LinkedIn</option>
              </select>

              <label>Scheduled date and time</label>

              <input
                required
                type="datetime-local"
                value={calendarForm.scheduled_at}
                onChange={event =>
                  setCalendarForm({
                    ...calendarForm,
                    scheduled_at: event.target.value
                  })
                }
              />

              <label>Post status</label>

              <select
                value={calendarForm.status}
                onChange={event =>
                  setCalendarForm({
                    ...calendarForm,
                    status: event.target.value
                  })
                }
              >
                <option value="draft">Draft</option>
                <option value="scheduled">Scheduled</option>
                <option value="published">Published</option>
              </select>

              <button
                className="primary-button"
                type="submit"
                disabled={moduleLoading}
              >
                {editingCalendarId
                  ? 'Update entry'
                  : 'Save entry'}
              </button>

              {editingCalendarId && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setEditingCalendarId(null);
                    setCalendarForm({ ...emptyCalendarForm });
                  }}
                >
                  Cancel edit
                </button>
              )}
            </form>

            {moduleError && (
              <p className="honest-note">{moduleError}</p>
            )}

            {moduleMessage && (
              <p className="honest-note">{moduleMessage}</p>
            )}

            <div className="management-list">
              <h3>
                Saved calendar entries ({calendarPosts.length})
              </h3>

              {moduleLoading ? (
                <p>Loading calendar...</p>
              ) : calendarPosts.length === 0 ? (
                <p>No calendar entries saved yet.</p>
              ) : (
                calendarPosts.map(post => (
                  <article
                    className="management-item"
                    key={post.id}
                  >
                    <div>
                      <strong>{post.title}</strong>
                      <p>
                        {post.platform} · {post.status} · {post.scheduled_at}
                      </p>
                      <p>{post.caption}</p>
                    </div>

                    <button
                      className="secondary-button"
                      onClick={() => editCalendarPost(post)}
                    >
                      Edit
                    </button>

                    <button
                      className="secondary-button"
                      onClick={() => deleteCalendarPost(post.id)}
                    >
                      Delete
                    </button>
                  </article>
                ))
              )}
            </div>
          </section>
        );

      // ------------------------------------
      // CUSTOMER MANAGEMENT
      // ------------------------------------

      case 'Customers':
        return (
          <section className="data-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">CUSTOMER WORKSPACE</span>
                <h2>Customer Management</h2>
                <p>
                  Manage customer records stored in your local workspace.
                </p>
              </div>

              <button
                className="secondary-button"
                onClick={loadManagementModule}
                disabled={moduleLoading}
              >
                <RefreshCw size={15}/> Refresh
              </button>
            </div>

            <form
              onSubmit={saveCustomer}
              className="management-form"
            >
              <h3>
                {editingCustomerId
                  ? 'Edit customer'
                  : 'Add customer'}
              </h3>

              <input
                required
                placeholder="Customer name"
                value={customerForm.name}
                onChange={event =>
                  setCustomerForm({
                    ...customerForm,
                    name: event.target.value
                  })
                }
              />

              <input
                type="email"
                placeholder="Email address"
                value={customerForm.email}
                onChange={event =>
                  setCustomerForm({
                    ...customerForm,
                    email: event.target.value
                  })
                }
              />

              <input
                placeholder="Company"
                value={customerForm.company}
                onChange={event =>
                  setCustomerForm({
                    ...customerForm,
                    company: event.target.value
                  })
                }
              />

              <textarea
                placeholder="Customer notes"
                value={customerForm.notes}
                onChange={event =>
                  setCustomerForm({
                    ...customerForm,
                    notes: event.target.value
                  })
                }
              />

              <label>Customer status</label>

              <select
                value={customerForm.status}
                onChange={event =>
                  setCustomerForm({
                    ...customerForm,
                    status: event.target.value
                  })
                }
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>

              <button
                className="primary-button"
                type="submit"
                disabled={moduleLoading}
              >
                {editingCustomerId
                  ? 'Update customer'
                  : 'Save customer'}
              </button>

              {editingCustomerId && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setEditingCustomerId(null);
                    setCustomerForm({ ...emptyCustomerForm });
                  }}
                >
                  Cancel edit
                </button>
              )}
            </form>

            {moduleError && (
              <p className="honest-note">{moduleError}</p>
            )}

            {moduleMessage && (
              <p className="honest-note">{moduleMessage}</p>
            )}

            <div className="management-list">
              <h3>Saved customers ({customers.length})</h3>

              {moduleLoading ? (
                <p>Loading customers...</p>
              ) : customers.length === 0 ? (
                <p>No customer records saved yet.</p>
              ) : (
                customers.map(customer => (
                  <article
                    className="management-item"
                    key={customer.id}
                  >
                    <div>
                      <strong>{customer.name}</strong>
                      <p>
                        {customer.email || 'No email'} ·
                        {' '}{customer.company || 'No company'}
                      </p>
                      <p>Status: {customer.status}</p>
                      <p>{customer.notes}</p>
                    </div>

                    <button
                      className="secondary-button"
                      onClick={() => editCustomer(customer)}
                    >
                      Edit
                    </button>

                    <button
                      className="secondary-button"
                      onClick={() => deleteCustomer(customer.id)}
                    >
                      Delete
                    </button>
                  </article>
                ))
              )}
            </div>
          </section>
        );

      // ------------------------------------
      // ADMIN PANEL
      // ------------------------------------

      case 'Admin Panel':
        return (
          <section className="data-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">WORKSPACE ADMINISTRATION</span>
                <h2>Admin Panel</h2>
                <p>
                  Summary calculated from saved workspace database records.
                </p>
              </div>

              <button
                className="secondary-button"
                onClick={loadManagementModule}
                disabled={moduleLoading}
              >
                <RefreshCw size={15}/> Refresh summary
              </button>
            </div>

            {moduleError && (
              <p className="honest-note">{moduleError}</p>
            )}

            {moduleMessage && (
              <p className="honest-note">{moduleMessage}</p>
            )}

            {moduleLoading ? (
              <p>Loading admin summary...</p>
            ) : (
              <div className="metric-grid">
                {[
                  ['Total customers', adminSummary.total_customers],
                  ['Active customers', adminSummary.active_customers],
                  ['Calendar entries', adminSummary.total_calendar_posts],
                  ['Draft posts', adminSummary.draft_posts],
                  ['Scheduled posts', adminSummary.scheduled_posts],
                  ['Published entries', adminSummary.published_posts]
                ].map(([label, value]) => (
                  <article
                    className="metric-card"
                    key={label}
                  >
                    <div className="metric-top">
                      <span>{label}</span>
                    </div>

                    <strong>{value ?? 'N/A'}</strong>

                    <small>Local workspace database</small>
                  </article>
                ))}
              </div>
            )}

            <p className="honest-note">
              Security notice: backend authentication and role-based
              authorization are not configured. Do not expose this
              admin workspace publicly until security is added.
            </p>
          </section>
        );

      // ------------------------------------
      // SETTINGS
      // ------------------------------------

      case 'Settings':
        return (
          <section className="data-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">WORKSPACE PREFERENCES</span>
                <h2>Settings</h2>
                <p>
                  Update preferences saved by your backend.
                </p>
              </div>

              <button
                className="secondary-button"
                onClick={loadManagementModule}
                disabled={moduleLoading}
              >
                <RefreshCw size={15}/> Reload
              </button>
            </div>

            {moduleError && (
              <p className="honest-note">{moduleError}</p>
            )}

            {moduleMessage && (
              <p className="honest-note">{moduleMessage}</p>
            )}

            {moduleLoading ? (
              <p>Loading settings...</p>
            ) : (
              <form
                className="management-form"
                onSubmit={saveSettings}
              >
                <label>
                  Display name

                  <input
                    value={appSettings.display_name || ''}
                    onChange={event =>
                      setAppSettings({
                        ...appSettings,
                        display_name: event.target.value
                      })
                    }
                  />
                </label>

                <label>
                  Workspace name

                  <input
                    value={appSettings.workspace_name || ''}
                    onChange={event =>
                      setAppSettings({
                        ...appSettings,
                        workspace_name: event.target.value
                      })
                    }
                  />
                </label>

                <label>
                  Timezone

                  <input
                    value={appSettings.timezone || ''}
                    onChange={event =>
                      setAppSettings({
                        ...appSettings,
                        timezone: event.target.value
                      })
                    }
                    placeholder="Asia/Kolkata"
                  />
                </label>

                <label>
                  Default platform

                  <select
                    value={appSettings.default_platform || 'instagram'}
                    onChange={event =>
                      setAppSettings({
                        ...appSettings,
                        default_platform: event.target.value
                      })
                    }
                  >
                    <option value="instagram">Instagram</option>
                    <option value="facebook">Facebook</option>
                    <option value="linkedin">LinkedIn</option>
                  </select>
                </label>

                <label className="notification-setting">
                  <input
                    type="checkbox"
                    checked={Boolean(appSettings.notifications)}
                    onChange={event =>
                      setAppSettings({
                        ...appSettings,
                        notifications: event.target.checked
                      })
                    }
                  />

                  Enable notifications preference
                </label>

                <button
                  className="primary-button"
                  type="submit"
                >
                  Save settings
                </button>
              </form>
            )}
          </section>
        );

      default:
        return null;
    }
  }

  // ----------------------------------------
  // MAIN APPLICATION UI
  // ----------------------------------------

  return (
    <div className="control-app">

      <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>

        <div className="brand">
          <div className="brand-mark">
            <Activity size={23}/>
          </div>

          <div>
            <strong>CONTROL SYSTEM</strong>
            <span>Social Media Management</span>
          </div>

          <button
            className="mobile-close"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={19}/>
          </button>
        </div>

        <div className="workspace-label">MAIN MENU</div>

        {['WORKSPACE', 'PUBLISHING', 'MANAGEMENT'].map(group => (
          <div className="nav-group" key={group}>
            <span className="nav-heading">{group}</span>

            {navigation
              .filter(item => item.group === group)
              .map(item => {
                const Icon = item.icon;

                return (
                  <button
                    key={item.label}
                    className={`nav-item ${
                      activePage === item.label ? 'active' : ''
                    }`}
                    onClick={() => {
                      setActivePage(item.label);
                      setSearch('');
                      setModuleMessage('');
                      setModuleError('');
                      setSidebarOpen(false);
                    }}
                  >
                    <Icon size={18}/>
                    <span>{item.label}</span>

                    {activePage === item.label && (
                      <span className="active-mark"/>
                    )}
                  </button>
                );
              })}
          </div>
        ))}

        <div className="sidebar-bottom">
          <div className="live-status">
            <span className="live-dot"/> Windsor API
          </div>

          <p>Connected data only. No fabricated metrics.</p>

          <div className="sidebar-version">
            CONTROL SYSTEM · 1.0
          </div>
        </div>
      </aside>

      {sidebarOpen && (
        <button
          className="sidebar-overlay"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close menu"
        />
      )}

      <main className="main-area">

        <header className="topbar">
          <button
            className="mobile-menu"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu size={21}/>
          </button>

          <div className="topbar-breadcrumb">
            Workspace <span>/</span> {activePage}
          </div>

          <div className="topbar-right">
            <div className="topbar-live">
              <span className="live-dot"/> Live integration
            </div>

            <button
              className="refresh-button"
              onClick={() => {
                if (
                  ['Content Calendar', 'Customers', 'Admin Panel', 'Settings']
                    .includes(activePage)
                ) {
                  loadManagementModule();
                } else {
                  loadAccounts(true);
                  loadData(true);
                }
              }}
              disabled={accountLoading || moduleLoading}
            >
              <RefreshCw size={16}/>
              <span>Refresh</span>
            </button>
          </div>
        </header>

        <div className="page-content">

          <section className="page-title-row">
            <div>
              <span className="eyebrow">
                SOCIAL MEDIA WORKSPACE
              </span>

              <h1>{activePage}</h1>

              <p>
                Manage and monitor your connected social media data.
              </p>
            </div>

            <div className="date-label">
              <Clock3 size={15}/>
              {datePreset.replace('_', ' ')}
            </div>
          </section>

          <section className="connection-banner">
            <div className="connection-symbol">
              <Database size={19}/>
            </div>

            <div className="connection-copy">
              <strong>{status}</strong>

              <span>
                {selectedPlatform.name} ·
                {' '}{currentAccounts.length} matching account(s)
              </span>
            </div>

            <span className="connection-indicator">
              <span className="live-dot"/> API status
            </span>
          </section>

          {error && (
            <div className="error-banner">
              <AlertCircle size={19}/>

              <div>
                <strong>Connection message</strong>
                <p>{error}</p>
              </div>
            </div>
          )}

          {[
            'Overview',
            'Analytics',
            'Posts Management',
            'Comments Management',
            'Social Accounts',
            'Reports'
          ].includes(activePage) && (
            <section className="filter-bar">

              <label>
                <span>PLATFORM</span>

                <select
                  value={platform}
                  onChange={event => selectPlatform(event.target.value)}
                >
                  {platforms.map(item => (
                    <option value={item.id} key={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>CONNECTED ACCOUNT</span>

                <select
                  value={accountId}
                  onChange={event => setAccountId(event.target.value)}
                >
                  <option value="">All available accounts</option>

                  {currentAccounts.map((account, index) => (
                    <option
                      key={index}
                      value={account.account_id || account.id}
                    >
                      {account.account_name ||
                        account.name ||
                        account.account_id ||
                        account.id}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>DATE RANGE</span>

                <select
                  value={datePreset}
                  onChange={event => setDatePreset(event.target.value)}
                >
                  <option value="last_7d">Last 7 days</option>
                  <option value="last_30d">Last 30 days</option>
                  <option value="last_90d">Last 90 days</option>
                  <option value="last_year">Last year</option>
                </select>
              </label>

              <button
                className="apply-button"
                onClick={() => loadData(true)}
                disabled={loading}
              >
                <Filter size={15}/>
                {loading ? 'Loading...' : 'Apply filters'}
              </button>

            </section>
          )}

          {activePage === 'Overview' && (
            <div className="section-caption">
              <div>
                <span className="live-dot"/> LIVE PERFORMANCE
              </div>

              <span>
                Metrics calculated from returned API fields only
              </span>
            </div>
          )}

          {pageContent()}

          <footer className="page-footer">
            <span>CONTROL SYSTEM</span>
            <span>Powered by connected Windsor.ai data</span>
          </footer>

        </div>
      </main>
    </div>
  );
}

export default App;
