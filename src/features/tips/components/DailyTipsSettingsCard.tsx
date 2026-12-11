import { forwardRef } from 'react';
import { Bell, BellRing, Clock3, ExternalLink, MoonStar } from 'lucide-react';
import { Switch } from '../../../components/Controls';
import { useTips } from '../state/TipsContext';

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: h, label: `${String(h).padStart(2, '0')}:00` }));

export const DailyTipsSettingsCard = forwardRef<HTMLElement>(function DailyTipsSettingsCard(_props, ref) {
  const { settings, updateSettings, permission, requestPermission, openNotificationSettings, nextDelivery, isNative } = useTips();
  return (
    <section ref={ref} id="tips" className="tool-card" aria-label="Daily tool tips">
      <div className="card-header"><span className="eyebrow"><Bell size={13} /> NOTIFICATIONS</span><h2>Daily tool tips</h2></div>
      <Switch
        checked={settings.enabled}
        onChange={(enabled) => updateSettings({ enabled })}
        label="One useful STB tip per day"
        description={isNative
          ? 'Silent, low-priority local notification with Take me there / Remind me later / Notification settings. Never more than once a day.'
          : 'On the web, STB shows one dismissible tip card per day while the app is open (browsers cannot promise offline daily alarms).'}
      />
      {settings.enabled && (
        <>
          <div className="settings-row">
            <div><label htmlFor="tip-time"><strong>Delivery time</strong></label><small>{nextDelivery ? `Next: ${nextDelivery.at.toLocaleString()}` : 'Scheduled for the next open day outside quiet hours.'}</small></div>
            <select id="tip-time" value={settings.hour} onChange={(e) => updateSettings({ hour: Number(e.target.value) })}>
              {HOURS.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
            </select>
          </div>
          <div className="settings-row">
            <div><strong><MoonStar size={13} style={{ verticalAlign: '-2px' }} /> Quiet hours</strong><small>No tips (or reminders) arrive inside this window.</small></div>
            <div className="button-row" style={{ margin: 0 }}>
              <select aria-label="Quiet hours start" value={settings.quietStartHour} onChange={(e) => updateSettings({ quietStartHour: Number(e.target.value) })}>
                {HOURS.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
              </select>
              <select aria-label="Quiet hours end" value={settings.quietEndHour} onChange={(e) => updateSettings({ quietEndHour: Number(e.target.value) })}>
                {HOURS.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
              </select>
            </div>
          </div>
          {isNative && permission !== 'granted' && (
            <div className="settings-row">
              <div><strong><BellRing size={13} style={{ verticalAlign: '-2px' }} /> Android notification access</strong><small>{permission === 'denied' ? 'Notifications are blocked. Allow STB in Android Settings to receive tips.' : 'Allow notifications once; music playback controls share the same Android permission.'}</small></div>
              <button type="button" className="button button-secondary button-small" onClick={() => void (permission === 'denied' ? openNotificationSettings() : requestPermission())}>
                {permission === 'denied' ? <ExternalLink size={14} /> : <BellRing size={14} />} {permission === 'denied' ? 'Open settings' : 'Allow tips'}
              </button>
            </div>
          )}
          {isNative && permission === 'granted' && (
            <button type="button" className="text-link" onClick={() => void openNotificationSettings()}><Clock3 size={13} /> Android notification settings</button>
          )}
        </>
      )}
    </section>
  );
});
