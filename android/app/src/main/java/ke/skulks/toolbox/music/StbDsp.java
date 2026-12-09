package ke.skulks.toolbox.music;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import org.json.JSONException;
import org.json.JSONObject;

/** Mirrors src/features/music/lib/eq.ts and crossfade.ts for the native dual-deck engine. */
public final class StbDsp {
    public static final double[] DEFAULT_FREQS = {32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000};

    public boolean eqEnabled = true;
    public double[] frequencies = DEFAULT_FREQS.clone();
    public double[] gains = new double[DEFAULT_FREQS.length];
    public double preampDb = 0;
    public int bassBoostStrength = 0;
    public long crossfadeMs = 6000;
    public String crossfadeCurve = "equal-power";
    public float playbackSpeed = 1f;

    public static double clamp(double value, double min, double max) {
        return Math.max(min, Math.min(max, value));
    }

    public void apply(JSObject raw) {
        if (raw == null) return;
        Boolean enabled = raw.getBool("eqEnabled");
        if (enabled != null) eqEnabled = enabled;

        double[] nextFreqs = readDoubles(raw, "frequencies", DEFAULT_FREQS);
        double[] nextGains = readDoubles(raw, "gains", new double[nextFreqs.length]);
        if (nextFreqs.length > 0 && nextGains.length == nextFreqs.length) {
            frequencies = nextFreqs;
            gains = new double[nextGains.length];
            for (int i = 0; i < nextGains.length; i++) {
                gains[i] = eqEnabled ? clamp(nextGains[i], -15, 15) : 0;
            }
        }
        Double preamp = readNumber(raw, "preampDb");
        if (preamp != null && Double.isFinite(preamp)) preampDb = clamp(preamp, -36, 6);
        Integer strength = readInt(raw, "bassBoostStrength");
        if (strength != null) bassBoostStrength = eqEnabled ? (int) clamp(strength, 0, 1000) : 0;
        Long fade = readLong(raw, "crossfadeMs");
        if (fade != null) crossfadeMs = (long) clamp(fade, 0, 12000);
        String curve = raw.getString("crossfadeCurve", null);
        if ("linear".equals(curve) || "smooth".equals(curve) || "equal-power".equals(curve)) {
            crossfadeCurve = curve;
        }
        Double speed = readNumber(raw, "playbackSpeed");
        if (speed != null && Double.isFinite(speed)) playbackSpeed = (float) clamp(speed, 0.5, 2.5);
    }

    private static double[] readDoubles(JSObject raw, String key, double[] fallback) {
        try {
            if (!raw.has(key) || raw.isNull(key)) return fallback;
            JSArray array = JSArray.from(raw.get(key));
            double[] out = new double[array.length()];
            for (int i = 0; i < array.length(); i++) {
                double value = array.optDouble(i, Double.NaN);
                if (!Double.isFinite(value)) return fallback;
                out[i] = value;
            }
            return out;
        } catch (Exception ignored) {
            return fallback;
        }
    }

    public static Double readNumber(JSONObject obj, String key) {
        try {
            if (obj == null || !obj.has(key) || obj.isNull(key)) return null;
            double value = obj.getDouble(key);
            return Double.isFinite(value) ? value : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    public static Integer readInt(JSONObject obj, String key) {
        Double value = readNumber(obj, key);
        return value == null ? null : (int) Math.round(value);
    }

    public static Long readLong(JSONObject obj, String key) {
        Double value = readNumber(obj, key);
        return value == null ? null : Math.round(value);
    }

    /** Log-frequency linear interpolation onto the phone's hardware EQ center frequency. */
    public double interpolate(double targetHz) {
        if (!eqEnabled || frequencies.length == 0 || targetHz <= 0) return 0;
        int last = frequencies.length - 1;
        if (targetHz <= frequencies[0]) return gains[0];
        if (targetHz >= frequencies[last]) return gains[last];
        double logTarget = Math.log10(targetHz);
        for (int i = 0; i < last; i++) {
            double left = frequencies[i];
            double right = frequencies[i + 1];
            if (targetHz >= left && targetHz <= right) {
                double span = Math.log10(Math.max(1, right)) - Math.log10(Math.max(1, left));
                double t = span == 0 ? 0 : (logTarget - Math.log10(Math.max(1, left))) / span;
                return gains[i] + t * (gains[i + 1] - gains[i]);
            }
        }
        return 0;
    }

    /**
     * Pure linear trim for attenuation. Positive preamp above unity is capped to avoid
     * digital clipping; auto-headroom in the shared TS layer trims boosted curves first.
     */
    public float preampLinear() {
        double safeDb = Math.min(0, preampDb);
        return (float) clamp(Math.pow(10.0, safeDb / 20.0), 0.0, 1.0);
    }

    public static float smoothStep(float t) {
        float x = (float) clamp(t, 0, 1);
        return x * x * (3 - 2 * x);
    }

    /** @return [outgoingGain, incomingGain] */
    public static float[] curveGains(String curve, float progress) {
        float t = (float) clamp(progress, 0, 1);
        if ("linear".equals(curve)) return new float[]{1 - t, t};
        float shaped = "smooth".equals(curve) ? smoothStep(t) : t;
        return new float[]{
            (float) Math.cos((shaped * Math.PI) / 2),
            (float) Math.sin((shaped * Math.PI) / 2),
        };
    }

    public static long effectiveCrossfadeMs(long durationMs, long requestedMs) {
        if (requestedMs < 1000 || durationMs <= 0) return 0;
        return Math.min(requestedMs, (long) Math.floor(durationMs * 0.45));
    }

    public JSObject toJson() {
        JSObject out = new JSObject();
        out.put("eqEnabled", eqEnabled);
        JSArray freqs = new JSArray();
        JSArray bandGains = new JSArray();
        try {
            for (int i = 0; i < frequencies.length; i++) {
                freqs.put(frequencies[i]);
                bandGains.put(gains[i]);
            }
        } catch (JSONException ignored) {
            // Frequencies and gains are sanitized finite doubles before reaching here.
        }
        out.put("frequencies", freqs);
        out.put("gains", bandGains);
        out.put("preampDb", preampDb);
        out.put("bassBoostStrength", bassBoostStrength);
        out.put("crossfadeMs", crossfadeMs);
        out.put("crossfadeCurve", crossfadeCurve);
        out.put("playbackSpeed", (double) playbackSpeed);
        return out;
    }
}
