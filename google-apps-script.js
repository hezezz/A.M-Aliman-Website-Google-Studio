var OWNER_EMAIL = 'adrianaliman86@gmail.com';
var SOCIAL_MEDIA_EMAIL = 'nuevahezekiah00@gmail.com';
var BUSINESS_EMAIL = 'amalimansiphoning@gmail.com';

// Prevent HTML/XSS injection in Gmail notifications
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Prevent Google Sheets Formula Injection (=, +, -, @, tab, CR) and control-char smuggling
function sanitizeCell(str, maxLen) {
  var clean = String(str === null || str === undefined ? '' : str)
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim();
  if (maxLen && clean.length > maxLen) {
    clean = clean.slice(0, maxLen);
  }
  if (/^[=+\-@\t\r]/.test(clean)) {
    clean = "'" + clean;
  }
  return clean;
}

// Strict single-recipient email check (rejects CRLF/comma header injection)
function normalizeEmail(raw) {
  var s = String(raw === null || raw === undefined ? '' : raw).trim().slice(0, 120);
  if (!s) return '';
  if (/[\r\n\s,;<>]/.test(s)) return null;
  return /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/.test(s) ? s.toLowerCase() : null;
}

function jsonOut(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

// Validate real YYYY-MM-DD calendar date within reasonable booking bounds (-1 day to +365 days)
function isValidScheduleDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  var parts = dateStr.split('-');
  var y = Number(parts[0]);
  var m = Number(parts[1]);
  var d = Number(parts[2]);
  var check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== (m - 1) || check.getUTCDate() !== d) {
    return false;
  }
  var todayManila = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd');
  var tp = todayManila.split('-');
  var todayMs = Date.UTC(Number(tp[0]), Number(tp[1]) - 1, Number(tp[2]));
  var diffDays = (check.getTime() - todayMs) / 86400000;
  return diffDays >= -1 && diffDays <= 365;
}

function buildBookingRowsHtml(name, phone, clientEmail, propType, service, address, urgency, reqDate, reqTimeRaw) {
  var emailRow = clientEmail
    ? '<tr><td style="padding: 8px 0; color: #64748b;">Email</td><td style="padding: 8px 0; font-weight: bold;">' + escapeHtml(clientEmail) + '</td></tr>'
    : '';
  return '<table style="width: 100%; border-collapse: collapse; font-size: 14px;">' +
    '<tr><td style="padding: 8px 0; color: #64748b;">Client Name</td><td style="padding: 8px 0; font-weight: bold;">' + escapeHtml(name) + '</td></tr>' +
    '<tr><td style="padding: 8px 0; color: #64748b;">Mobile</td><td style="padding: 8px 0; font-weight: bold; color: #059669;">' + escapeHtml(phone) + '</td></tr>' +
    emailRow +
    '<tr><td style="padding: 8px 0; color: #64748b;">Property</td><td style="padding: 8px 0; font-weight: bold;">' + escapeHtml(propType) + '</td></tr>' +
    '<tr><td style="padding: 8px 0; color: #64748b;">Service</td><td style="padding: 8px 0; font-weight: bold; color: #028090;">' + escapeHtml(service) + '</td></tr>' +
    '<tr><td style="padding: 8px 0; color: #64748b;">Address</td><td style="padding: 8px 0; font-weight: bold;">' + escapeHtml(address) + '</td></tr>' +
    '<tr><td style="padding: 8px 0; color: #64748b;">Urgency</td><td style="padding: 8px 0; font-weight: bold; color: #d97706;">' + escapeHtml(urgency) + '</td></tr>' +
    '<tr><td style="padding: 8px 0; color: #64748b;">Schedule</td><td style="padding: 8px 0; font-weight: bold;">' + escapeHtml(reqDate) + ' @ ' + escapeHtml(reqTimeRaw) + '</td></tr>' +
  '</table>';
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents || e.postData.contents.length > 8192) {
      return jsonOut({ status: 'error', message: 'Invalid request' });
    }

    var data = JSON.parse(e.postData.contents);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return jsonOut({ status: 'error', message: 'Invalid payload' });
    }

    // Honeypot anti-bot check: real users leave "website" blank
    if (data.website) {
      return jsonOut({ status: 'ok', ticketId: 'BLOCKED' });
    }

    // Strict server-side input validation & sanitization
    var name = sanitizeCell(data.name, 80);
    var phoneRaw = String(data.phone || '').replace(/\D/g, '');
    var phone = sanitizeCell(phoneRaw, 15);
    var clientEmail = normalizeEmail(data.email);
    if (clientEmail === null) {
      return jsonOut({ status: 'error', message: 'Invalid email address' });
    }
    var propAllow = { Residential: 'Residential', Commercial: 'Commercial', Industrial: 'Industrial' };
    var propType = propAllow[String(data.propertyType || '').trim()] || sanitizeCell(data.propertyType, 30) || 'Residential';
    var service = sanitizeCell(data.service, 80);
    var address = sanitizeCell(data.address, 180) || 'Metro Manila / CALABARZON';
    var urgency = sanitizeCell(data.urgency, 60) || 'Standard';
    var reqDate = String(data.date || '').trim();
    var reqTimeRaw = String(data.time || '').trim();
    var isValidTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(reqTimeRaw) || reqTimeRaw === 'ASAP';
    var reqTime = sanitizeCell(reqTimeRaw || 'ASAP', 16);

    if (!name || !service || phoneRaw.length < 10 || phoneRaw.length > 13 || !isValidScheduleDate(reqDate) || !isValidTime) {
      return jsonOut({ status: 'error', message: 'Invalid booking fields' });
    }

    var rawTicket = String(data.ticketId || '').replace(/[^A-Za-z0-9\-]/g, '').slice(0, 24);
    var ticketId = sanitizeCell(rawTicket, 24) || ('AMA-' + Math.floor(1000 + Math.random() * 9000));
    var rescheduleFrom = sanitizeCell(String(data.rescheduleFrom || '').replace(/[^A-Za-z0-9\-]/g, ''), 24);

    // Acquire ScriptLock before dedupe + rate limits + Sheet read/append/color
    var lock = LockService.getScriptLock();
    lock.waitLock(10000);

    var cache = CacheService.getScriptCache();
    var dedupeTicketKey = 'tkt_' + ticketId;
    var dedupeSlotKey = 'slot_' + phoneRaw + '_' + reqDate + '_' + reqTimeRaw;
    var bucket = Math.floor(Date.now() / 600000); // 10-minute window
    var rateKey = 'rate_' + bucket;
    var emailBucketKey = clientEmail ? ('eml_' + clientEmail.replace(/[^a-z0-9]/g, '_').slice(0, 80)) : '';

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getActiveSheet();
    var sheetTz = ss.getSpreadsheetTimeZone() || 'Asia/Manila';
    var hasTimeOverlap = false;
    var now = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd hh:mm a');
    var consentLog = sanitizeCell(data.privacyAcceptedAt, 40) || now;

    try {
      if (cache.get(dedupeTicketKey) || cache.get(dedupeSlotKey)) {
        return jsonOut({ status: 'ok', ticketId: ticketId, duplicate: true });
      }
      var rateCount = Number(cache.get(rateKey) || 0);
      if (rateCount >= 25) {
        return jsonOut({ status: 'error', message: 'Too many requests, please call hotline directly' });
      }
      if (emailBucketKey) {
        var emailCount = Number(cache.get(emailBucketKey) || 0);
        if (emailCount >= 3) {
          return jsonOut({ status: 'error', message: 'Hourly email limit reached for this address' });
        }
      }

      if (sheet.getLastRow() === 0) {
        sheet.appendRow([
          'Timestamp', 'Ticket ID', 'Status', 'Urgency',
          'Client Name', 'Mobile Number', 'Property Type',
          'Service Needed', 'Address', 'Schedule Date', 'Preferred Time',
          'Client Email', 'Consent Accepted At'
        ]);
        sheet.getRange(1, 1, 1, 13).setFontWeight('bold').setBackground('#0b2545').setFontColor('#ffffff');
        sheet.setFrozenRows(1);
      }

      // Check if another active booking already exists for the exact same Date & Time
      var lastRowBefore = sheet.getLastRow();
      if (lastRowBefore > 1 && reqDate && reqTimeRaw) {
        var existingRows = sheet.getRange(2, 1, lastRowBefore - 1, 11).getValues();
        for (var i = 0; i < existingRows.length; i++) {
          var rowStatus = String(existingRows[i][2] || '').toUpperCase();
          var rowDate = existingRows[i][9];
          var rowTime = existingRows[i][10];
          if (rowDate instanceof Date) {
            rowDate = Utilities.formatDate(rowDate, sheetTz, 'yyyy-MM-dd');
          } else {
            rowDate = String(rowDate || '').replace(/^'/, '').trim();
          }
          if (rowTime instanceof Date) {
            rowTime = Utilities.formatDate(rowTime, sheetTz, 'HH:mm');
          } else {
            rowTime = String(rowTime || '').replace(/^'/, '').trim();
          }
          if (rowStatus !== 'CANCELLED' && rowStatus !== 'RESCHEDULED' && rowDate === reqDate && rowTime === reqTimeRaw) {
            hasTimeOverlap = true;
          }
          if (rescheduleFrom && String(existingRows[i][1] || '').trim() === rescheduleFrom) {
            sheet.getRange(i + 2, 3).setValue('RESCHEDULED');
            sheet.getRange(i + 2, 1, 1, 13).setBackground('#e0f2fe');
          }
        }
      }

      var statusLabel = hasTimeOverlap ? 'OVERLAP - ASSIGN 2ND TRUCK' : (rescheduleFrom ? 'RESCHEDULED' : 'PENDING DISPATCH');

      sheet.appendRow([
        now,
        ticketId,
        statusLabel,
        urgency,
        name,
        phone,
        propType,
        service,
        address,
        reqDate,
        reqTime,
        sanitizeCell(clientEmail, 120),
        consentLog
      ]);

      var lastRow = sheet.getLastRow();
      if (hasTimeOverlap) {
        sheet.getRange(lastRow, 1, 1, 13).setBackground('#fee2e2');
      } else if (urgency.toLowerCase().indexOf('urgent') !== -1) {
        sheet.getRange(lastRow, 1, 1, 13).setBackground('#fef3c7');
      }

      cache.put(dedupeTicketKey, '1', 300);
      cache.put(dedupeSlotKey, '1', 300);
      cache.put(rateKey, String(rateCount + 1), 600);
      if (emailBucketKey) {
        cache.put(emailBucketKey, String(Number(cache.get(emailBucketKey) || 0) + 1), 3600);
      }
    } finally {
      lock.releaseLock();
    }

    // Sync to Google Calendar with Owner invite + 5-hour (300 min) reminder
    if (reqDate && /^\d{2}:\d{2}$/.test(reqTimeRaw)) {
      try {
        var startDateTime = new Date(reqDate + 'T' + reqTimeRaw + ':00+08:00');
        if (!isNaN(startDateTime.getTime())) {
          var endDateTime = new Date(startDateTime.getTime() + 2 * 60 * 60 * 1000);
          var overlapPrefix = hasTimeOverlap ? '[OVERLAP / 2ND TRUCK] ' : '';
          var eventTitle = overlapPrefix + 'DISPATCH #' + ticketId + ': ' + service + ' - ' + address;
          var eventDesc =
            'Ticket ID: #' + ticketId + '\n' +
            'Client: ' + name + '\n' +
            'Mobile: ' + phoneRaw + '\n' +
            (clientEmail ? 'Email: ' + clientEmail + '\n' : '') +
            'Property: ' + propType + '\n' +
            'Service: ' + service + '\n' +
            'Address: ' + address + '\n' +
            'Urgency: ' + urgency;

          var calEvent = CalendarApp.getDefaultCalendar().createEvent(eventTitle, startDateTime, endDateTime, {
            description: eventDesc,
            location: address,
            guests: OWNER_EMAIL,
            sendInvites: true
          });
          calEvent.removeAllReminders();
          calEvent.addEmailReminder(300);
          calEvent.addPopupReminder(300);
        }
      } catch (calErr) {
        Logger.log('Calendar sync error: ' + calErr);
      }
    }

    var recipients = [OWNER_EMAIL, SOCIAL_MEDIA_EMAIL, BUSINESS_EMAIL].filter(function(email) {
      return email && email.indexOf('@') !== -1;
    }).join(',');

    var waPhone = phoneRaw.indexOf('0') === 0 ? '63' + phoneRaw.slice(1) : phoneRaw;
    var subjectPrefix = hasTimeOverlap ? '[2ND TRUCK NEEDED - SAME TIME SLOT] ' : '';
    var subject = subjectPrefix + 'NEW BOOKING #' + ticketId + ': ' + service + ' - ' + address;

    var overlapBanner = hasTimeOverlap
      ? '<div style="background: #dc2626; color: #ffffff; padding: 10px; text-align: center; font-weight: bold; font-size: 13px;">WARNING: Another client already booked ' + escapeHtml(reqDate) + ' @ ' + escapeHtml(reqTimeRaw) + '. Assign a 2nd truck or reschedule.</div>'
      : '';

    var tableHtml = buildBookingRowsHtml(name, phone, clientEmail, propType, service, address, urgency, reqDate, reqTimeRaw);

    var adminHtmlBody =
      '<div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 2px solid #f77f00; border-radius: 16px; overflow: hidden;">' +
        overlapBanner +
        '<div style="background: #0b2545; color: #ffffff; padding: 20px; text-align: center;">' +
          '<div style="font-size: 12px; font-weight: bold; letter-spacing: 1px; color: #fbbf24; text-transform: uppercase;">URGENT DISPATCH ALERT</div>' +
          '<h2 style="margin: 6px 0 0; font-size: 22px;">New Booking Confirmed!</h2>' +
          '<p style="margin: 4px 0 0; font-size: 13px; color: #cbd5e1;">Ticket <strong>#' + escapeHtml(ticketId) + '</strong> - Logged to Sheet &amp; Calendar</p>' +
        '</div>' +
        '<div style="padding: 20px; background: #ffffff; color: #1e293b;">' +
          tableHtml +
          '<div style="margin-top: 20px; text-align: center;">' +
            '<a href="tel:' + escapeHtml(phoneRaw) + '" style="display: inline-block; background: #059669; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 999px; font-weight: bold; font-size: 13px; margin: 4px;">Call Client Now</a>' +
            '<a href="https://wa.me/' + escapeHtml(waPhone) + '" style="display: inline-block; background: #0b2545; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 999px; font-weight: bold; font-size: 13px; margin: 4px;">Message on WhatsApp</a>' +
          '</div>' +
        '</div>' +
      '</div>';

    // Isolate MailApp failures so an already-logged booking never falsely reports failure
    if (recipients) {
      try {
        if (MailApp.getRemainingDailyQuota() > 0) {
          MailApp.sendEmail({
            to: recipients,
            subject: subject,
            htmlBody: adminHtmlBody
          });
        }
      } catch (mailErr) {
        Logger.log('Admin MailApp error: ' + mailErr);
      }
    }

    // Send isolated confirmation email strictly to clientEmail only (no other clients' data exposed)
    if (clientEmail) {
      var reschedUrl = 'https://amalimansiphoning.com/?reschedule=' + encodeURIComponent(ticketId) + '#stage-calendar';
      var clientHtmlBody =
        '<div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 2px solid #f77f00; border-radius: 16px; overflow: hidden;">' +
          '<div style="background: #0b2545; color: #ffffff; padding: 20px; text-align: center;">' +
            '<div style="font-size: 12px; font-weight: bold; letter-spacing: 1px; color: #fbbf24; text-transform: uppercase;">A.M. ALIMAN DISPATCH CONFIRMATION</div>' +
            '<h2 style="margin: 6px 0 0; font-size: 22px;">Booking Confirmed!</h2>' +
            '<p style="margin: 4px 0 0; font-size: 13px; color: #cbd5e1;">Ticket <strong>#' + escapeHtml(ticketId) + '</strong> - Our team has received your request</p>' +
          '</div>' +
          '<div style="padding: 20px; background: #ffffff; color: #1e293b;">' +
            tableHtml +
            '<div style="margin-top: 20px; text-align: center;">' +
              '<a href="tel:09499777000" style="display: inline-block; background: #059669; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 999px; font-weight: bold; font-size: 13px; margin: 4px;">Call Dispatcher</a>' +
              '<a href="' + reschedUrl + '" style="display: inline-block; background: #0b2545; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 999px; font-weight: bold; font-size: 13px; margin: 4px;">Reschedule Slot</a>' +
            '</div>' +
          '</div>' +
        '</div>';
      try {
        if (MailApp.getRemainingDailyQuota() > 0) {
          MailApp.sendEmail({
            to: clientEmail,
            replyTo: OWNER_EMAIL,
            name: 'A.M. Aliman Siphoning & Plumbing',
            subject: 'Booking Confirmed #' + ticketId + ' - A.M. Aliman Services',
            htmlBody: clientHtmlBody
          });
        }
      } catch (cErr) {
        Logger.log('Client MailApp error: ' + cErr);
      }
    }

    return jsonOut({ status: 'ok', ticketId: ticketId, overlap: hasTimeOverlap });
  } catch (err) {
    Logger.log('doPost error: ' + err);
    return jsonOut({ status: 'error', message: 'Booking failed' });
  }
}
