import { logger } from '../common/json-logger';

/**
 * Optional OpenTelemetry hook. When OTEL_EXPORTER_OTLP_ENDPOINT (or
 * APPLICATIONINSIGHTS_CONNECTION_STRING) is set and the matching package is installed in the
 * image, tracing starts before Nest loads. Nothing is required for local development.
 *   - Application Insights: npm i @azure/monitor-opentelemetry
 *   - OTLP collector:       npm i @opentelemetry/auto-instrumentations-node
 */
export function startTelemetry(): void {
  const appInsights = process.env.APPLICATIONINSIGHTS_CONNECTION_STRING;
  const otlp = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!appInsights && !otlp) return;
  try {
    if (appInsights) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { useAzureMonitor } = require('@azure/monitor-opentelemetry') as { useAzureMonitor: () => void };
      useAzureMonitor();
      logger.log({ msg: 'telemetry started', exporter: 'azure-monitor' }, 'Telemetry');
    } else {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@opentelemetry/auto-instrumentations-node/register');
      logger.log({ msg: 'telemetry started', exporter: 'otlp', endpoint: otlp }, 'Telemetry');
    }
  } catch (err) {
    logger.warn({ msg: 'telemetry package not installed, tracing disabled', error: (err as Error).message }, 'Telemetry');
  }
}
