/** The shops run on Pakistan time, whatever the device clock's zone is. */
export const APP_TIME_ZONE = 'Asia/Karachi'

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

/** A moment as a YYYY-MM-DD date in Pakistan time. */
export const isoDateInPk = (d: Date = new Date()) => fmt.format(d)

/** Today's date in Pakistan time, as YYYY-MM-DD. */
export const todayPk = () => isoDateInPk()
