import prisma from '../config/prisma.js'

async function findByTask(taskId) {
  return prisma.reminder.findMany({
    where: { taskId },
    orderBy: { remindAt: 'asc' },
  })
}

async function findById(reminderId) {
  return prisma.reminder.findUnique({
    where: { reminderId },
    include: {
      task: {
        include: {
          user: { select: { userId: true, fullName: true } },
        },
      },
    },
  })
}

async function findDueReminders(now, userId) {
  const where = {
    status: 'SCHEDULED',
    remindAt: { lte: now },
  }
  if (userId) {
    where.task = { userId }
  }
  return prisma.reminder.findMany({
    where,
    include: {
      task: {
        include: {
          user: { select: { userId: true, fullName: true } },
        },
      },
    },
    orderBy: { remindAt: 'asc' },
  })
}

/**
 * Nhắc nhở SCHEDULED trong tương lai (chưa tới giờ) — dùng để app Android
 * lên lịch báo native (AlarmManager) trước, khác với findDueReminders chỉ
 * lấy cái đã tới giờ. `untilHorizon` chặn khoảng xa quá (mặc định 14 ngày)
 * để không lên lịch hàng nghìn alarm cho việc lặp xa tít tắp.
 */
async function findUpcomingReminders(now, untilHorizon, userId) {
  const where = {
    status: 'SCHEDULED',
    remindAt: { gt: now, lte: untilHorizon },
  }
  if (userId) {
    where.task = { userId }
  }
  return prisma.reminder.findMany({
    where,
    include: { task: { select: { taskId: true, title: true } } },
    orderBy: { remindAt: 'asc' },
  })
}

async function countActiveByTask(taskId) {
  return prisma.reminder.count({
    where: {
      taskId,
      status: { not: 'CANCELLED' },
    },
  })
}

async function create(taskId, remindAt) {
  return prisma.reminder.create({
    data: {
      taskId,
      remindAt: new Date(remindAt),
      status: 'SCHEDULED',
    },
  })
}

async function update(reminderId, data) {
  return prisma.reminder.update({
    where: { reminderId },
    data,
  })
}

async function deleteReminder(reminderId) {
  return prisma.reminder.delete({
    where: { reminderId },
  })
}

export default {
  findByTask,
  findById,
  findDueReminders,
  findUpcomingReminders,
  countActiveByTask,
  create,
  update,
  deleteReminder,
}
