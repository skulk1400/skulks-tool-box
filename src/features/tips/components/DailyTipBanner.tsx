import { Clock3, Lightbulb, Settings2, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useTips } from '../state/TipsContext';

/** Web in-app daily tip (and a native fallback card if notification permission is off). */
export function DailyTipBanner() {
  const { todayTip, webTipVisible, dismissWebTip, remindWebTipLater } = useTips();
  const navigate = useNavigate();
  if (!webTipVisible) return null;
  return (
    <aside className="daily-tip-banner" aria-label="Tip of the day">
      <span className="daily-tip-icon"><Lightbulb size={17} /></span>
      <div className="daily-tip-copy">
        <strong>{todayTip.title}</strong>
        <p>{todayTip.body}</p>
        <div className="daily-tip-actions">
          <button type="button" className="text-link" onClick={() => { dismissWebTip(); navigate(todayTip.route); }}>{todayTip.actionLabel} →</button>
          <button type="button" className="text-button" onClick={remindWebTipLater}><Clock3 size={12} /> Remind me later</button>
          <Link to="/settings?section=tips" className="text-button" onClick={dismissWebTip}><Settings2 size={12} /> Notification settings</Link>
        </div>
      </div>
      <button type="button" className="icon-button" aria-label="Dismiss today's tip" onClick={dismissWebTip}><X size={15} /></button>
    </aside>
  );
}
