/**
 * Deterministic OEE explanations from grounded plant facts.
 * Used when LLM is off, times out, or returns unusable text.
 */

function n(value, digits = 1) {
  if (value == null || value === '') return null;
  const x = Number(value);
  if (!Number.isFinite(x)) return null;
  return Number(x.toFixed(digits));
}

function pct(value) {
  const x = n(value);
  return x == null ? '—' : `${x}%`;
}

function band(value) {
  const x = Number(value);
  if (!Number.isFinite(x)) return 'unknown';
  if (x >= 85) return 'strong';
  if (x >= 60) return 'watch';
  return 'weak';
}

function weakestFactor(metrics = {}) {
  const rows = [
    { key: 'availability', label: 'Availability', value: n(metrics.availability) },
    { key: 'performance', label: 'Performance', value: n(metrics.performance) },
    { key: 'quality', label: 'Quality', value: n(metrics.quality) },
  ].filter((r) => r.value != null);
  if (rows.length < 2) return null;
  const min = rows.reduce((acc, row) => (row.value < acc.value ? row : acc), rows[0]);
  const max = rows.reduce((acc, row) => (row.value > acc.value ? row : acc), rows[0]);
  if (min.value === max.value) return null;
  return min;
}

function topReasons(downtime = []) {
  const counts = new Map();
  for (const row of downtime) {
    const reason = String(row.reason || 'Unspecified downtime').trim() || 'Unspecified downtime';
    counts.set(reason, (counts.get(reason) || 0) + (Number(row.minutes) || 1));
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([reason, minutes]) => `${reason} (${Math.round(minutes)} min)`);
}

function machineNames(downtime = []) {
  return [...new Set(downtime.map((d) => d.asset_name || d.asset_id).filter(Boolean))];
}

function intervalPhrase(count) {
  return `${count} downtime interval${count === 1 ? '' : 's'}`;
}

function isWindowMetric(metric) {
  return metric === 'downtime' || metric === 'downtime_intervals' || metric === 'mtbf';
}

function explainFromFacts(context) {
  const metric = context.metric || 'oee';
  const title = context.title || 'Production metric';
  const metrics = context.metrics || {};
  const downtime = context.downtime || [];
  const breakdowns = context.breakdowns || [];
  const alerts = context.alerts || [];
  const weak = weakestFactor(metrics);
  const reasons = topReasons(downtime);
  const machines = machineNames(downtime);
  const why = [];
  const checks = [];
  const windowMetric = isWindowMetric(metric);

  if (metric === 'downtime_intervals') {
    const count = downtime.length;
    why.push(
      count
        ? `${intervalPhrase(count)} ${count === 1 ? 'was' : 'were'} recorded in this window.`
        : 'No downtime intervals were recorded in this window.',
    );
    if (count) {
      why.push(
        `${machines.length} machine${machines.length === 1 ? '' : 's'} had at least one interval` +
          (machines.length ? ` (${machines.join(', ')})` : '') +
          (reasons.length ? `, mainly ${reasons.join('; ')}.` : '.'),
      );
      const mins = metrics.downtime_minutes != null ? Math.round(metrics.downtime_minutes) : null;
      if (mins != null) {
        why.push(`Those intervals add up to ${mins} minutes of downtime.`);
      }
      const openCount = downtime.filter((d) => d.open).length;
      if (openCount) {
        why.push(`${openCount} interval${openCount === 1 ? ' is' : 's are'} still open.`);
      }
    }
  } else if (metric === 'downtime') {
    const mins = metrics.downtime_minutes != null ? Math.round(metrics.downtime_minutes) : 0;
    why.push(
      downtime.length
        ? `Total downtime in this window is ${mins} minutes across ${intervalPhrase(downtime.length)}.`
        : 'Total downtime in this window is 0 minutes because no intervals were recorded.',
    );
    if (downtime.length) {
      why.push(
        `${machines.length} machine${machines.length === 1 ? '' : 's'} contributed` +
          (machines.length ? ` (${machines.join(', ')})` : '') +
          (reasons.length ? `, mainly ${reasons.join('; ')}.` : '.'),
      );
      const longest = [...downtime].sort((a, b) => (b.minutes || 0) - (a.minutes || 0))[0];
      if (longest) {
        why.push(
          `The longest interval is ${longest.asset_name || longest.asset_id} · ${longest.reason || 'Unspecified'} · ${longest.minutes} min.`,
        );
      }
    }
  } else if (metric === 'availability' || metric === 'machine_availability') {
    why.push(
      `Availability is ${pct(metrics.availability ?? metrics.machine_availability)}. It falls when machines sit in recorded downtime.`,
    );
    if (downtime.length) {
      const mins = metrics.downtime_minutes != null ? ` totalling ${Math.round(metrics.downtime_minutes)} min` : '';
      why.push(
        `${intervalPhrase(downtime.length)} are in this window${mins}` +
          (reasons.length ? `, mainly ${reasons.join('; ')}.` : '.'),
      );
    } else {
      why.push('No downtime intervals were recorded for this window, so availability stays high unless data is missing.');
    }
  } else if (metric === 'performance') {
    why.push(
      `Performance is ${pct(metrics.performance)}. It compares actual output against the ideal cycle time while the machine was available.`,
    );
    if (metrics.actual != null && metrics.target != null) {
      why.push(`Actual output is ${metrics.actual} against a target of ${metrics.target}.`);
    }
  } else if (metric === 'quality' || metric === 'first_pass_yield' || metric === 'scrap_rate') {
    why.push(
      `Quality / first-pass yield is ${pct(metrics.quality ?? metrics.first_pass_yield)}. Scrap rate is ${pct(metrics.scrap_rate)}.`,
    );
    if (metrics.defective != null) {
      why.push(`Defective / scrap quantity recorded: ${metrics.defective}.`);
    }
  } else if (metric === 'mtbf') {
    const rows = metrics.mtbf_by_machine || [];
    why.push(
      'MTBF is mean time between failures: operating minutes divided by the number of downtime failures in the selected window.',
    );
    if (metrics.mtbf_minutes != null) {
      if (rows.length === 1) {
        const row = rows[0];
        const failures = row.mtbf_failures != null ? row.mtbf_failures : downtime.length;
        const operating =
          row.mtbf_operating_minutes != null ? Math.round(row.mtbf_operating_minutes) : null;
        why.push(
          `${row.asset_name || row.asset_id} MTBF is ${Math.round(metrics.mtbf_minutes)} minutes` +
            (operating != null && failures
              ? `, from ${operating} operating minutes ÷ ${failures} failure${failures === 1 ? '' : 's'}.`
              : '.'),
        );
      } else if (metrics.mtbf_is_average) {
        why.push(
          `Average MTBF across ${rows.length} machines is ${Math.round(metrics.mtbf_minutes)} minutes.`,
        );
        for (const row of rows.slice(0, 3)) {
          if (row.mtbf_minutes == null) continue;
          why.push(`${row.asset_name || row.asset_id} MTBF is ${Math.round(row.mtbf_minutes)} minutes.`);
        }
      } else {
        why.push(`Current MTBF for this view is ${Math.round(metrics.mtbf_minutes)} minutes.`);
      }
    } else {
      why.push('MTBF is not available because there are no downtime failures in this window.');
    }
    if (downtime.length) {
      why.push(
        `${intervalPhrase(downtime.length)} ${downtime.length === 1 ? 'is' : 'are'} counted as failures in this window` +
          (reasons.length ? `, mainly ${reasons.join('; ')}.` : '.'),
      );
    }
  } else if (metric === 'rolling_availability') {
    why.push(
      metrics.rolling_latest != null
        ? `Latest rolling availability is ${pct(metrics.rolling_latest)}.`
        : 'Rolling availability has no hourly samples yet.',
    );
    if (metrics.rolling_min != null && metrics.rolling_max != null) {
      why.push(`Across the last 12 hours, availability ranged from ${pct(metrics.rolling_min)} to ${pct(metrics.rolling_max)}.`);
    }
    if (downtime.length) {
      why.push(
        `${intervalPhrase(downtime.length)} overlap today` +
          (reasons.length ? `, mainly ${reasons.join('; ')}.` : '.'),
      );
    }
  } else if (metric === 'achievement') {
    why.push(
      `Target achievement is ${pct(metrics.achievement_pct)} (${metrics.actual ?? 0} actual vs ${metrics.target ?? 0} target).`,
    );
  } else if (metric === 'cycle_time') {
    why.push(
      metrics.cycle_time_avg != null
        ? `Average ideal cycle time on machines with production data is ${metrics.cycle_time_avg} minutes.`
        : 'Cycle time is not available because production counts have not been entered.',
    );
  } else {
    const oeeVal = metrics.oee;
    if (oeeVal == null) {
      why.push('OEE is not available yet because production counts have not been entered for this date/shift.');
    } else {
      why.push(
        `OEE is ${pct(oeeVal)}. It is Availability × Performance × Quality, so the weakest of those three pulls OEE down.`,
      );
    }
    if (weak) {
      why.push(`${weak.label} is the weakest factor here at ${pct(weak.value)} (${band(weak.value)}).`);
    } else if (metrics.availability != null) {
      why.push(`Availability is ${pct(metrics.availability)}. Performance and Quality need production counts before they can pull OEE down.`);
    }
    if (!context.has_production_data) {
      why.push('Performance, Quality and OEE stay blank or zero until production counts are entered for this date/shift.');
    }
  }

  if (!windowMetric && alerts.length) {
    why.push(
      `${alerts.length} live CBM/OPC alert${alerts.length === 1 ? ' is' : 's are'} active` +
        `: ${alerts
          .slice(0, 3)
          .map((a) => `${a.asset_name || a.asset_id} (${a.tag_full_path || 'tag'} = ${a.value ?? '—'})`)
          .join('; ')}.`,
    );
  }

  if (!windowMetric && breakdowns.length) {
    why.push(
      `Recent breakdown history includes ${breakdowns.length} record${breakdowns.length === 1 ? '' : 's'}` +
        `: ${breakdowns
          .slice(0, 3)
          .map((b) => `${b.asset_name || b.asset_id}${b.reason ? ` — ${b.reason}` : ''}`)
          .join('; ')}.`,
    );
  } else if (!windowMetric && (metric === 'oee' || metric === 'availability')) {
    why.push('No recent breakdown tickets were found for the machines in this view.');
  }

  if (windowMetric) {
    if (downtime.some((d) => d.open)) {
      checks.push('Close or update any downtime interval that is still open.');
    }
    if (metric === 'mtbf') {
      checks.push('Confirm each downtime interval in this window is a real failure that should count toward MTBF.');
      checks.push('Check that the From/To dates match the window used on the Machine Availability page.');
    } else if (downtime.length) {
      checks.push('Review each interval start, end, and reason against the downtime log.');
      checks.push('Confirm the longest downtime reasons are coded correctly.');
    } else {
      checks.push('If a machine was stopped, record the downtime interval so this window is complete.');
    }
  } else {
    if (downtime.some((d) => d.open)) {
      checks.push('Close or update any downtime interval that is still open.');
    }
    if (weak?.key === 'availability' || downtime.length) {
      checks.push('Review the longest downtime reasons and confirm they are coded correctly.');
    }
    if (weak?.key === 'performance') {
      checks.push('Check ideal cycle time, speed losses, and whether actual counts were entered for this shift.');
    }
    if (weak?.key === 'quality') {
      checks.push('Inspect scrap / defect entry and the process step creating rejects.');
    }
    if (alerts.length) {
      checks.push('Open the live CBM alerts and confirm whether the tag is still outside limit.');
    }
    if (!checks.length) {
      checks.push('Keep monitoring this metric against the same line, date and shift filters.');
    }
  }

  const summaryParts = [why[0], why[1] || ''].filter(Boolean);

  return {
    title,
    plain_summary: summaryParts.join(' '),
    why: why.slice(0, 5),
    suggested_checks: checks.slice(0, 4),
  };
}

module.exports = { explainFromFacts };
