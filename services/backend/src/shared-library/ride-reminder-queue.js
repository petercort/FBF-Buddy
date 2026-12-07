import { Op } from 'sequelize';

export const RIDE_REMINDER_DELAY_MS = 5 * 60 * 1000;

export async function queueRideReminder(RideRemindersTable, {
  activityId,
  userId,
  bikeId,
  message,
  now = new Date()
}) {
  const reminder = message
    ? { userId, bikeId, message }
    : null;

  if (!reminder) {
    const queued = await RideRemindersTable.findOne({ where: { activityId } });
    if (queued?.status === 'pending') {
      await RideRemindersTable.update(
        { status: 'cancelled' },
        { where: { activityId, status: 'pending' } }
      );
    }
    return;
  }

  const [queued, created] = await RideRemindersTable.findOrCreate({
    where: { activityId },
    defaults: {
      activityId,
      ...reminder,
      scheduledAt: new Date(now.getTime() + RIDE_REMINDER_DELAY_MS),
      status: 'pending'
    }
  });

  if (created || queued.status === 'sent') {
    return;
  }

  const values = {
    ...reminder,
    status: queued.status === 'cancelled' ? 'pending' : queued.status
  };
  if (queued.status === 'cancelled') {
    values.scheduledAt = new Date(now.getTime() + RIDE_REMINDER_DELAY_MS);
  }

  await RideRemindersTable.update(values, {
    where: { activityId, status: queued.status }
  });
}

export async function sendDueRideReminders(RideRemindersTable, sendDiscordMessage, now = new Date()) {
  const queuedReminders = await RideRemindersTable.findAll({
    where: { status: 'pending', scheduledAt: { [Op.lte]: now } },
    order: [['scheduledAt', 'ASC']]
  });

  for (const reminder of queuedReminders) {
    const [claimed] = await RideRemindersTable.update(
      { status: 'sending' },
      { where: { activityId: reminder.activityId, status: 'pending' } }
    );
    if (claimed === 0) {
      continue;
    }

    try {
      await sendDiscordMessage(reminder.userId, reminder.message);
      await RideRemindersTable.update(
        { status: 'sent' },
        { where: { activityId: reminder.activityId, status: 'sending' } }
      );
    } catch (error) {
      await RideRemindersTable.update(
        { status: 'pending' },
        { where: { activityId: reminder.activityId, status: 'sending' } }
      );
      throw error;
    }
  }
}
