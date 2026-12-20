/* OpenAPI 3.0 description of the Eventful API (served by Swagger UI at /api/docs, JSON at /api/docs.json). */

const json = (schema: object) => ({ 'application/json': { schema } });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const ok = (description: string, schema?: object) => ({ description, ...(schema ? { content: json(schema) } : {}) });
const idParam = (name = 'id', description = 'Resource id (UUID)') => ({ name, in: 'path', required: true, description, schema: { type: 'string', format: 'uuid' } });
const secured = [{ bearerAuth: [] }];
const errors = {
  '400': ok('Validation error', ref('Error')),
  '401': ok('Missing or invalid token', ref('Error')),
  '403': ok('Not allowed for this role / not your resource', ref('Error')),
  '404': ok('Not found', ref('Error')),
};
const pick = (...codes: string[]) => Object.fromEntries(codes.map((c) => [c, (errors as Record<string, unknown>)[c]]));

const reminderSpec = {
  type: 'object',
  description: 'Lead time before the event. Use offsetMinutes OR amount + unit.',
  properties: {
    offsetMinutes: { type: 'integer', example: 90 },
    amount: { type: 'integer', example: 2 },
    unit: { type: 'string', enum: ['minutes', 'hours', 'days', 'weeks'], example: 'weeks' },
  },
};

const pageParams = [
  { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
  { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, maximum: 100 } },
];

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Eventful API',
    version: '1.0.0',
    description:
      'Event ticketing platform. **Creators** publish events, see attendees, analytics and payments; **eventees** browse events, pay with Paystack, receive QR-code tickets and set reminders.\n\n' +
      'Authenticate via `POST /api/auth/register` or `/login`, then click **Authorize** and paste the returned token. Money amounts are in Naira (NGN).',
  },
  servers: [{ url: '/', description: 'This server' }],
  tags: [
    { name: 'Auth' },
    { name: 'Events' },
    { name: 'Tickets & QR' },
    { name: 'Payments' },
    { name: 'Reminders' },
    { name: 'Analytics' },
    { name: 'Sharing' },
  ],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Error: { type: 'object', properties: { error: { type: 'string' }, details: {} } },
      User: {
        type: 'object',
        properties: { id: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, role: { type: 'string', enum: ['creator', 'eventee'] } },
      },
      AuthResult: { type: 'object', properties: { user: ref('User'), token: { type: 'string' } } },
      Event: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          creatorId: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          category: { type: 'string', example: 'concert' },
          venue: { type: 'string' },
          startsAt: { type: 'string', format: 'date-time' },
          endsAt: { type: 'string', format: 'date-time', nullable: true },
          price: { type: 'number', description: 'Naira; 0 = free', example: 5000 },
          currency: { type: 'string', example: 'NGN' },
          capacity: { type: 'integer' },
          ticketsSold: { type: 'integer' },
          ticketsRemaining: { type: 'integer' },
          reminderOffsetsMinutes: { type: 'array', items: { type: 'integer' } },
          imageUrl: { type: 'string', nullable: true },
          shareUrl: { type: 'string' },
        },
      },
      EventInput: {
        type: 'object',
        required: ['title', 'description', 'venue', 'startsAt', 'price', 'capacity'],
        properties: {
          title: { type: 'string', example: 'Afrobeats Live 2027' },
          description: { type: 'string' },
          category: { type: 'string', example: 'concert' },
          venue: { type: 'string', example: 'Eko Convention Centre, Lagos' },
          startsAt: { type: 'string', format: 'date-time' },
          endsAt: { type: 'string', format: 'date-time' },
          price: { type: 'number', example: 5000 },
          capacity: { type: 'integer', example: 500 },
          imageUrl: { type: 'string' },
          reminders: { type: 'array', items: reminderSpec, example: [{ amount: 1, unit: 'weeks' }, { amount: 1, unit: 'days' }] },
        },
      },
      Ticket: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          eventId: { type: 'string' },
          status: { type: 'string', enum: ['valid', 'used'] },
          scannedAt: { type: 'string', format: 'date-time', nullable: true },
          qrUrl: { type: 'string' },
        },
      },
      Payment: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          reference: { type: 'string' },
          eventId: { type: 'string' },
          quantity: { type: 'integer' },
          amount: { type: 'number' },
          status: { type: 'string', enum: ['pending', 'success', 'failed', 'refund_required'] },
          paidAt: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      Reminder: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          eventId: { type: 'string' },
          offsetMinutes: { type: 'integer' },
          leadTime: { type: 'string', example: '1 day' },
          remindAt: { type: 'string', format: 'date-time' },
          source: { type: 'string', enum: ['creator', 'user'] },
          sent: { type: 'boolean' },
        },
      },
    },
  },
  paths: {
    '/api/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Create an account as a creator or an eventee',
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['name', 'email', 'password', 'role'],
            properties: { name: { type: 'string' }, email: { type: 'string' }, password: { type: 'string', minLength: 8 }, role: { type: 'string', enum: ['creator', 'eventee'] } },
          }),
        },
        responses: { '201': ok('Account created', ref('AuthResult')), '400': errors['400'], '409': ok('Email already registered', ref('Error')) },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Log in and receive a JWT',
        requestBody: { required: true, content: json({ type: 'object', required: ['email', 'password'], properties: { email: { type: 'string' }, password: { type: 'string' } } }) },
        responses: { '200': ok('Logged in', ref('AuthResult')), '401': errors['401'] },
      },
    },
    '/api/auth/me': { get: { tags: ['Auth'], summary: 'Current user', security: secured, responses: { '200': ok('The user', { type: 'object', properties: { user: ref('User') } }), ...pick('401') } } },

    '/api/events': {
      get: {
        tags: ['Events'],
        summary: 'Browse events (eventees discover what they can attend)',
        security: secured,
        parameters: [
          ...pageParams,
          { name: 'category', in: 'query', schema: { type: 'string' } },
          { name: 'q', in: 'query', description: 'Search title, description and venue', schema: { type: 'string' } },
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'upcoming', in: 'query', description: 'Only future events (default true)', schema: { type: 'boolean', default: true } },
        ],
        responses: { '200': ok('Paginated events', { type: 'object', properties: { data: { type: 'array', items: ref('Event') }, page: { type: 'integer' }, total: { type: 'integer' }, totalPages: { type: 'integer' } } }), ...pick('401') },
      },
      post: {
        tags: ['Events'],
        summary: 'Create an event (creators). Include `reminders` to set automatic reminders for ticket holders.',
        security: secured,
        requestBody: { required: true, content: json(ref('EventInput')) },
        responses: { '201': ok('Created', { type: 'object', properties: { event: ref('Event') } }), ...pick('400', '401', '403') },
      },
    },
    '/api/events/mine': { get: { tags: ['Events'], summary: 'Events I created (creators)', security: secured, responses: { '200': ok('List', { type: 'object', properties: { data: { type: 'array', items: ref('Event') } } }), ...pick('401', '403') } } },
    '/api/events/{id}': {
      get: { tags: ['Events'], summary: 'Get one event', security: secured, parameters: [idParam()], responses: { '200': ok('Event', { type: 'object', properties: { event: ref('Event') } }), ...pick('401', '404') } },
      patch: {
        tags: ['Events'],
        summary: 'Update my event (changing start time or reminders re-schedules ticket holders\' reminders)',
        security: secured,
        parameters: [idParam()],
        requestBody: { required: true, content: json(ref('EventInput')) },
        responses: { '200': ok('Updated', { type: 'object', properties: { event: ref('Event') } }), '409': ok('Conflict (e.g. capacity below tickets sold)', ref('Error')), ...pick('400', '401', '403', '404') },
      },
      delete: { tags: ['Events'], summary: 'Delete my event (only if no tickets were sold)', security: secured, parameters: [idParam()], responses: { '204': ok('Deleted'), '409': ok('Tickets already sold', ref('Error')), ...pick('401', '403', '404') } },
    },
    '/api/events/{id}/attendees': {
      get: { tags: ['Events'], summary: 'Who bought tickets to my event, and whether they were scanned', security: secured, parameters: [idParam()], responses: { '200': ok('Attendees'), ...pick('401', '403', '404') } },
    },
    '/api/events/{id}/share': {
      get: { tags: ['Sharing'], summary: 'Share links for Twitter/X, Facebook, LinkedIn, WhatsApp, Telegram, Reddit and email (public)', parameters: [idParam()], responses: { '200': ok('Links'), '404': errors['404'] } },
    },
    '/share/events/{id}': {
      get: { tags: ['Sharing'], summary: 'Public HTML page with Open Graph tags - the URL that gets shared', parameters: [idParam()], responses: { '200': { description: 'HTML page', content: { 'text/html': { schema: { type: 'string' } } } }, '404': errors['404'] } },
    },
    '/api/events/{id}/tickets': {
      post: {
        tags: ['Tickets & QR'],
        summary: 'Buy tickets (eventees). Paid events return a Paystack `authorizationUrl` to redirect the buyer to; free events issue tickets immediately.',
        security: secured,
        parameters: [idParam()],
        requestBody: { content: json({ type: 'object', properties: { quantity: { type: 'integer', default: 1, maximum: 10 }, callbackUrl: { type: 'string' } } }) },
        responses: { '201': ok('Checkout started (or tickets issued for free events)'), '409': ok('Not enough tickets left', ref('Error')), '502': ok('Paystack error', ref('Error')), ...pick('400', '401', '403', '404') },
      },
    },
    '/api/tickets/mine': { get: { tags: ['Tickets & QR'], summary: 'My tickets', security: secured, responses: { '200': ok('Tickets', { type: 'object', properties: { data: { type: 'array', items: ref('Ticket') } } }), ...pick('401') } } },
    '/api/tickets/{id}': { get: { tags: ['Tickets & QR'], summary: 'Ticket details (holder or event creator)', security: secured, parameters: [idParam()], responses: { '200': ok('Ticket', { type: 'object', properties: { ticket: ref('Ticket') } }), ...pick('401', '403', '404') } } },
    '/api/tickets/{id}/qr': {
      get: {
        tags: ['Tickets & QR'],
        summary: 'QR code for my ticket (PNG image, or JSON data URL with ?format=dataurl)',
        security: secured,
        parameters: [idParam(), { name: 'format', in: 'query', schema: { type: 'string', enum: ['png', 'dataurl'], default: 'png' } }],
        responses: { '200': { description: 'QR code', content: { 'image/png': { schema: { type: 'string', format: 'binary' } }, 'application/json': { schema: { type: 'object' } } } }, ...pick('401', '403', '404') },
      },
    },
    '/api/tickets/verify': {
      post: {
        tags: ['Tickets & QR'],
        summary: 'Scan a QR code at the door (creators). Marks the ticket as used.',
        security: secured,
        requestBody: { required: true, content: json({ type: 'object', required: ['code'], properties: { code: { type: 'string', description: 'The text decoded from the QR code' } } }) },
        responses: { '200': ok('Valid ticket - entry granted'), '409': ok('Ticket already used', ref('Error')), ...pick('400', '401', '403', '404') },
      },
    },
    '/api/payments': {
      get: {
        tags: ['Payments'],
        summary: 'Payment details for all my events (creators)',
        security: secured,
        parameters: [...pageParams, { name: 'eventId', in: 'query', schema: { type: 'string', format: 'uuid' } }, { name: 'status', in: 'query', schema: { type: 'string', enum: ['pending', 'success', 'failed', 'refund_required'] } }],
        responses: { '200': ok('Payments with payer details and total'), ...pick('401', '403') },
      },
    },
    '/api/payments/mine': { get: { tags: ['Payments'], summary: 'My payments (eventees)', security: secured, responses: { '200': ok('Payments'), ...pick('401') } } },
    '/api/payments/verify/{reference}': {
      get: { tags: ['Payments'], summary: 'Verify a payment with Paystack and issue tickets if paid', security: secured, parameters: [{ name: 'reference', in: 'path', required: true, schema: { type: 'string' } }], responses: { '200': ok('Payment + tickets'), ...pick('401', '403', '404') } },
    },
    '/api/payments/callback': {
      get: { tags: ['Payments'], summary: 'Paystack redirect target after checkout (public; verifies with Paystack)', parameters: [{ name: 'reference', in: 'query', required: true, schema: { type: 'string' } }], responses: { '200': ok('Payment + tickets'), '404': errors['404'] } },
    },
    '/api/payments/webhook': {
      post: {
        tags: ['Payments'],
        summary: 'Paystack webhook (`charge.success`). Authenticated by the `x-paystack-signature` HMAC header.',
        parameters: [{ name: 'x-paystack-signature', in: 'header', required: true, schema: { type: 'string' } }],
        responses: { '200': ok('Acknowledged'), '401': ok('Bad signature', ref('Error')) },
      },
    },
    '/api/events/{id}/reminders': {
      post: {
        tags: ['Reminders'],
        summary: 'Set my own reminder(s) for an event. Send one spec, or `{ "reminders": [spec, ...] }`.',
        security: secured,
        parameters: [idParam()],
        requestBody: { required: true, content: json({ oneOf: [reminderSpec, { type: 'object', properties: { reminders: { type: 'array', items: reminderSpec } } }] }) },
        responses: { '201': ok('Created', { type: 'object', properties: { reminder: ref('Reminder') } }), ...pick('400', '401', '404') },
      },
      get: { tags: ['Reminders'], summary: 'My reminders for an event', security: secured, parameters: [idParam()], responses: { '200': ok('Reminders'), ...pick('401') } },
    },
    '/api/reminders': { get: { tags: ['Reminders'], summary: 'All my reminders', security: secured, responses: { '200': ok('Reminders', { type: 'object', properties: { data: { type: 'array', items: ref('Reminder') } } }), ...pick('401') } } },
    '/api/reminders/{id}': { delete: { tags: ['Reminders'], summary: 'Delete one of my reminders', security: secured, parameters: [idParam()], responses: { '204': ok('Deleted'), ...pick('401', '404') } } },
    '/api/analytics/overview': {
      get: { tags: ['Analytics'], summary: 'All-time attendees, tickets sold, check-ins and revenue across my events, with per-event breakdown', security: secured, responses: { '200': ok('Overview'), ...pick('401', '403') } },
    },
    '/api/analytics/events/{id}': {
      get: { tags: ['Analytics'], summary: 'Tickets sold, buyers, and scanned QR codes for one event', security: secured, parameters: [idParam()], responses: { '200': ok('Event analytics'), ...pick('401', '403', '404') } },
    },
  },
};
