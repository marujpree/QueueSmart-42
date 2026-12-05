// Join Queue
// A2 requirements for this screen:
//  - Select a service
//  - View estimated wait time
//  - Join or leave a queue
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import UserShell from '../components/UserShell';
import { useServices } from '../context/ServiceContext';
import ServiceLoadStatus from '../components/ServiceLoadStatus';
import { apiGet, apiPost } from '../api';

const unreachableText = "Can't reach QueueSmart right now. Make sure the server is running, then refresh.";
const messageFor = (err) => (err.status ? err.message : unreachableText);

export default function JoinQueue() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [serviceId, setServiceId] = useState(params.get('service') || '');
  const [error, setError] = useState('');
  const { services, loading, error: loadError } = useServices();
  const [joining, setJoining] = useState(false);

  // the queue currently in, if any
  const [current, setCurrent] = useState(null);
  const [checkingCurrent, setCheckingCurrent] = useState(true);
  const [currentError, setCurrentError] = useState('');

  const [stats, setStats] = useState(null);
  const [alternative, setAlternative] = useState(null);
  const [reason, setReason] = useState('other');

  const openServices = services.filter((s) => s.isOpen);
  const service = openServices.find((s) => String(s.id) === serviceId);
  const selectedId = service?.id;

  const loadCurrent = useCallback(async () => {
    try {
      const data = await apiGet('/queues/me');
      setCurrent(data.entry ? data : null);
      setCurrentError('');
    } catch (err) {
      setCurrentError(messageFor(err));
    } finally {
      setCheckingCurrent(false);
    }
  }, []);

  useEffect(() => {
    loadCurrent();
  }, [loadCurrent]);

  useEffect(() => {
    setStats(null);
    setAlternative(null);
    if (!selectedId) return;

    let cancelled = false;
    apiGet(`/queues/${selectedId}/summary`)
      .then((summary) => {
        if (!cancelled) setStats({ waiting: summary.waiting, waitMinutes: summary.estimatedWaitMinutes });
      })
      .catch(() => {});
    // only a suggestion, so a failure just hides it
    apiGet(`/queues/${selectedId}/alternative`)
      .then((data) => {
        if (!cancelled) setAlternative(data.alternative);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (joining) return;
    if (!service) {
      setError('Please choose a service to join.');
      return;
    }
    setJoining(true);
    setError('');
    try {
      await apiPost('/queues/join', { serviceId: service.id, reason });
      navigate('/status');
    } catch (err) {
      const fieldText = err.fields ? Object.values(err.fields).join(' ') : '';
      setError([messageFor(err), fieldText].filter(Boolean).join(' '));
      // already in a queue
      if (err.status === 409) loadCurrent();
    } finally {
      setJoining(false);
    }
  };

  if (checkingCurrent) {
    return (
      <UserShell eyebrow="Join a queue" title="One step. Your spot is saved." subtitle="Pick a service below to get your personal queue token.">
        <p className="qs-muted" role="status">Loading…</p>
      </UserShell>
    );
  }

  if (current) {
    return (
      <UserShell
        eyebrow="Join a queue"
        title="You&apos;re already in line."
        subtitle="You can hold one place at a time. Leave your current queue to join another."
      >
        <div className="qs-card qs-pad">
          <p>
            You&apos;re in the <strong>{current.serviceName}</strong> queue.
          </p>
          <Link className="qs-btn" to="/status">View my place</Link>
        </div>
      </UserShell>
    );
  }

  return (
    <UserShell
      eyebrow="Join a queue"
      title="One step. Your spot is saved."
      subtitle="Pick a service below to get your personal queue token."
    >
      <div className="qs-grid">
        <form className="qs-card" onSubmit={handleSubmit} noValidate>
          <div className="qs-pad">
            {currentError && <p className="qs-error" role="alert">{currentError}</p>}
            <ServiceLoadStatus />
            {!loading && !loadError && openServices.length === 0 && <p className="qs-muted">No services are open right now.</p>}
            <label className="qs-label" htmlFor="service">Service</label>
            <select
              id="service"
              className="qs-select"
              value={serviceId}
              required
              disabled={loading || joining || Boolean(loadError)}
              aria-invalid={Boolean(error)}
              onChange={(e) => {
                setServiceId(e.target.value);
                setError('');
              }}
            >
              <option value="">Select a service…</option>
              {openServices.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            {error && <p className="qs-error" role="alert">{error}</p>}
      
            {service && <p className="qs-desc">{service.description}</p>}

            <label className="qs-label qs-label-gap" htmlFor="reason">Reason for visit</label>
            <select
              id="reason"
              className="qs-select"
              value={reason}
              disabled={joining}
              onChange={(e) => setReason(e.target.value)}
            >
              <option value="other">Something else</option>
              <option value="deadline_today">I have a deadline today</option>
              <option value="accessibility">Accessibility need</option>
              <option value="general_question">General question</option>
            </select>
          </div>
      
          <div className="qs-stats">
            <div>
              <strong>{stats ? stats.waiting : '–'}</strong>
              <span>People waiting</span>
            </div>
            <div>
              <strong>{stats ? stats.waitMinutes : '–'}{stats && <small> min</small>}</strong>
              <span>Estimated wait</span>
            </div>
          </div>
      
          <div className="qs-pad">
            {alternative && openServices.some((s) => s.id === alternative.serviceId) && (
              <div className="qs-suggest" role="status">
                <p>
                  <strong>{alternative.name}</strong> has a shorter wait: about {alternative.waitMinutes} min,
                  {' '}{alternative.minutesSaved} min less.
                </p>
                <button
                  type="button"
                  className="qs-btn qs-btn-ghost qs-btn-block"
                  disabled={joining}
                  onClick={() => {
                    setServiceId(String(alternative.serviceId));
                    setError('');
                  }}
                >
                  Switch to {alternative.name}
                </button>
              </div>
            )}
            <button type="submit" className="qs-btn qs-btn-block" disabled={loading || joining || Boolean(loadError) || !service}>
              {joining ? "Joining…" : "Join queue & get my token →"}
            </button>
            <p className="qs-fine">Your spot is free. You can leave at any time.</p>
          </div>
        </form>
      
        <Steps />
      </div>
    </UserShell>
  );
}

export function Steps() {
  return (
    <aside className="qs-card qs-side">
      <h2>Your day doesn&apos;t have to wait.</h2>
      <p>Once you join, your token is all you need. No crowded lines, no guesswork.</p>
      <ol className="qs-steps">
        <li><b>1</b><div><strong>Save your spot</strong><span>One registration. One personal token.</span></div></li>
        <li><b>2</b><div><strong>Make time for yourself</strong><span>Watch your position, not the line.</span></div></li>
        <li><b>3</b><div><strong>Be ready when called</strong><span>Head to the desk when it&apos;s your turn.</span></div></li>
      </ol>
    </aside>
  );
}
