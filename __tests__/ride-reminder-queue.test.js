import { jest } from '@jest/globals';
import {
  queueRideReminder,
  RIDE_REMINDER_DELAY_MS,
  sendDueRideReminders
} from '../services/backend/src/shared-library/ride-reminder-queue.js';

describe('Ride reminder queue', () => {
  const now = new Date('2026-01-01T00:00:00Z');

  it('schedules a ride reminder five minutes in the future', async () => {
    const RideRemindersTable = {
      findOrCreate: jest.fn().mockResolvedValue([{ status: 'pending' }, true])
    };

    await queueRideReminder(RideRemindersTable, {
      activityId: 'activity-1',
      userId: 'user-1',
      bikeId: 'bike-1',
      message: 'Wax reminder',
      now
    });

    expect(RideRemindersTable.findOrCreate).toHaveBeenCalledWith({
      where: { activityId: 'activity-1' },
      defaults: {
        activityId: 'activity-1',
        userId: 'user-1',
        bikeId: 'bike-1',
        message: 'Wax reminder',
        scheduledAt: new Date(now.getTime() + RIDE_REMINDER_DELAY_MS),
        status: 'pending'
      }
    });
  });

  it('updates the existing queued ride without delaying its delivery', async () => {
    const queued = { status: 'pending' };
    const RideRemindersTable = {
      findOrCreate: jest.fn().mockResolvedValue([queued, false]),
      update: jest.fn()
    };

    await queueRideReminder(RideRemindersTable, {
      activityId: 'activity-1',
      userId: 'user-1',
      bikeId: 'bike-2',
      message: 'Updated mileage',
      now
    });

    expect(RideRemindersTable.update).toHaveBeenCalledWith(
      { userId: 'user-1', bikeId: 'bike-2', message: 'Updated mileage', status: 'pending' },
      { where: { activityId: 'activity-1', status: 'pending' } }
    );
  });

  it('cancels a pending reminder when updated ride data no longer qualifies', async () => {
    const RideRemindersTable = {
      findOne: jest.fn().mockResolvedValue({ status: 'pending' }),
      update: jest.fn()
    };

    await queueRideReminder(RideRemindersTable, { activityId: 'activity-1' });

    expect(RideRemindersTable.update).toHaveBeenCalledWith(
      { status: 'cancelled' },
      { where: { activityId: 'activity-1', status: 'pending' } }
    );
  });

  it('sends a due reminder and marks it sent', async () => {
    const RideRemindersTable = {
      findAll: jest.fn().mockResolvedValue([
        { activityId: 'activity-1', userId: 'user-1', message: 'Wax reminder' }
      ]),
      update: jest.fn().mockResolvedValue([1])
    };
    const sendDiscordMessage = jest.fn();

    await sendDueRideReminders(RideRemindersTable, sendDiscordMessage, now);

    expect(sendDiscordMessage).toHaveBeenCalledWith('user-1', 'Wax reminder');
    expect(RideRemindersTable.update).toHaveBeenNthCalledWith(
      2,
      { status: 'sent' },
      { where: { activityId: 'activity-1', status: 'sending' } }
    );
  });

  it('returns a failed send to the pending queue for retry', async () => {
    const RideRemindersTable = {
      findAll: jest.fn().mockResolvedValue([
        { activityId: 'activity-1', userId: 'user-1', message: 'Wax reminder' }
      ]),
      update: jest.fn().mockResolvedValue([1])
    };
    const sendDiscordMessage = jest.fn().mockRejectedValue(new Error('Discord unavailable'));

    await expect(sendDueRideReminders(RideRemindersTable, sendDiscordMessage, now))
      .rejects.toThrow('Discord unavailable');

    expect(RideRemindersTable.update).toHaveBeenNthCalledWith(
      2,
      { status: 'pending' },
      { where: { activityId: 'activity-1', status: 'sending' } }
    );
  });
});
