import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { config } from '../config.js';

export function buildLeaveIcs(params: {
  uid: string;
  employeeEmail: string;
  employeeName: string;
  leaveType: string;
  startDate: string;
  endDate: string;
}): string {
  const startCompact = params.startDate.replace(/-/g, '');
  // DTEND in iCalendar is exclusive for VALUE=DATE
  const endDt = new Date(`${params.endDate}T00:00:00Z`);
  endDt.setUTCDate(endDt.getUTCDate() + 1);
  const endCompact = endDt.toISOString().slice(0, 10).replace(/-/g, '');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PeopleCore HRMS//Sandbox Calendar//EN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${params.uid}@peoplecore.local`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    `DTSTART;VALUE=DATE:${startCompact}`,
    `DTEND;VALUE=DATE:${endCompact}`,
    `SUMMARY:${params.employeeName} - ${params.leaveType} (Approved)`,
    `DESCRIPTION:Approved ${params.leaveType} leave in PeopleCore Sandbox`,
    `ATTENDEE;CN=${params.employeeName}:mailto:${params.employeeEmail}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

export async function sendSandboxEmail(msg: {
  to: string;
  subject: string;
  text: string;
  icsAttachment?: { filename: string; content: string };
  dedupKey: string;
}): Promise<{ transport: 'smtp' | 'local-mock-mail' }> {
  if (!(config.appEnv === 'local' && config.databaseUrl.startsWith('pglite://'))) {
    try {
      const transporter = nodemailer.createTransport({
        host: config.smtpHost,
        port: config.smtpPort,
        secure: false,
      });
      await transporter.sendMail({
        from: config.smtpFrom,
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
        attachments: msg.icsAttachment
          ? [{ filename: msg.icsAttachment.filename, content: msg.icsAttachment.content, contentType: 'text/calendar' }]
          : undefined,
      });
      return { transport: 'smtp' };
    } catch {
      // Fall through to local sandbox mail folder if Mailpit isn't running
    }
  }

  fs.mkdirSync(config.localMailDir, { recursive: true });
  const safeKey = msg.dedupKey.replace(/[^a-zA-Z0-9_-]/g, '_');
  const mailPayload = {
    mock: true,
    from: config.smtpFrom,
    to: msg.to,
    subject: msg.subject,
    text: msg.text,
    ics: msg.icsAttachment?.content ?? null,
    sentAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(config.localMailDir, `${safeKey}.json`), JSON.stringify(mailPayload, null, 2), 'utf8');
  return { transport: 'local-mock-mail' };
}
