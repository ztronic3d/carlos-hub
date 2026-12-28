' Small text and date helpers.
function plural(count as integer, one as string, many as string) as string
    if count = 1 then return one
    return many
end function

function whole(value as dynamic) as integer
    t = type(value)
    if t = "Integer" or t = "roInt" or t = "LongInteger" or t = "Float" or t = "roFloat" or t = "Double" or t = "roDouble" then return Int(value)
    return 0
end function

function words(value as dynamic) as string
    if type(value) = "String" or type(value) = "roString" then return value
    return ""
end function

function listOf(value as dynamic) as object
    if type(value) = "roArray" then return value
    return []
end function

' Titles arrive empty when the hub marks a job as private.
function jobTitle(item as object) as string
    title = words(item.title)
    if title = "" then return "1 private job"
    return title
end function

function monthShort(month as integer) as string
    return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][month - 1]
end function

function clockText(moment as object) as string
    hour = moment.GetHours()
    half = "AM"
    if hour >= 12 then half = "PM"
    hour = hour mod 12
    if hour = 0 then hour = 12
    minute = moment.GetMinutes().ToStr()
    if len(minute) = 1 then minute = "0" + minute
    return hour.ToStr() + ":" + minute + " " + half
end function

function localNow() as object
    moment = CreateObject("roDateTime")
    moment.ToLocalTime()
    return moment
end function

' "2026-12-25" as whole days, so two dates can be subtracted.
function dayNumber(iso as string) as integer
    moment = CreateObject("roDateTime")
    moment.FromISO8601String(left(iso, 10) + "T12:00:00")
    return Int(moment.AsSeconds() / 86400)
end function

function todayIso() as string
    moment = localNow()
    return moment.GetYear().ToStr() + "-" + right("0" + moment.GetMonth().ToStr(), 2) + "-" + right("0" + moment.GetDayOfMonth().ToStr(), 2)
end function

function deadlineText(iso as string) as string
    if len(iso) < 10 then return ""
    days = dayNumber(iso) - dayNumber(todayIso())
    if days = 0 then return "Today"
    if days = 1 then return "Tomorrow"
    text = monthShort(val(mid(iso, 6, 2), 10)) + " " + val(mid(iso, 9, 2), 10).ToStr()
    if days > 1 then text = text + ", in " + days.ToStr() + " days"
    return text
end function

' Seconds since 1970 for "2026-12-26T02:28:06.12+00:00". 0 if it can't be read.
function isoSeconds(iso as string) as integer
    if len(iso) < 19 then return 0
    moment = CreateObject("roDateTime")
    moment.FromISO8601String(left(iso, 19))
    seconds = moment.AsSeconds()
    zone = right(iso, 6)
    sign = left(zone, 1)
    if mid(zone, 4, 1) = ":" and (sign = "+" or sign = "-")
        offset = val(mid(zone, 2, 2), 10) * 3600 + val(mid(zone, 5, 2), 10) * 60
        if sign = "+" then seconds = seconds - offset else seconds = seconds + offset
    end if
    return seconds
end function

function greeting(hour as integer) as string
    if hour >= 5 and hour < 12 then return "Good morning"
    if hour >= 12 and hour < 17 then return "Good afternoon"
    return "Good evening"
end function
