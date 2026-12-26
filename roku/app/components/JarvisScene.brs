' Jarvis on the TV. Gold = needs you, cyan = an AI is working on it, coral = stuck, dim = quiet.
sub init()
    m.color = { ice: "0xEAF7FFFF", mist: "0x9DBBD0FF", cyan: "0x62E0FFFF", gold: "0xFFC24BFF", coral: "0xFF7466FF", mint: "0x7BE3B4FF", quiet: "0x33597AFF" }
    m.center = 380
    m.feed = invalid
    m.updatedAt = invalid
    m.problem = ""
    m.minuteShown = -1

    m.stage = m.top.findNode("stage")
    m.clock = styled("clock", 600, 92, m.color.ice)
    m.date = styled("date", 500, 44, m.color.mist)
    m.count = styled("count", 600, 156, m.color.ice)
    m.countText = styled("countText", 500, 38, m.color.gold)
    m.status = styled("status", 500, 34, m.color.mist)
    m.slices = m.top.findNode("slices")
    m.lists = m.top.findNode("lists")
    m.lab = m.top.findNode("lab")
    m.busy = false
    m.spinner = m.top.findNode("spinner")
    m.top.findNode("awake").disableScreenSaver = true

    m.art = ParseJson(ReadAsciiFile("pkg:/images/art.json"))
    buildMinutes()

    m.tick = m.top.findNode("tick")
    m.tick.observeField("fire", "onTick")
    m.tick.control = "start"

    m.config = ParseJson(ReadAsciiFile("pkg:/data/config.json"))
    if m.config.mode = "live"
        m.problem = "Connecting to your hub"
        m.task = CreateObject("roSGNode", "FeedTask")
        m.task.url = m.config.url
        m.task.apiKey = m.config.apiKey
        m.task.deviceKey = m.config.deviceKey
        m.task.observeField("result", "onResult")
        m.task.control = "RUN"
    else
        m.feed = ParseJson(ReadAsciiFile("pkg:/data/sample.json"))
    end if
    onTick()
    draw()
    m.top.setFocus(true)
end sub

' ---------- text and picture helpers ----------
function font(weight as integer, size as integer) as object
    node = CreateObject("roSGNode", "Font")
    node.uri = "pkg:/fonts/saira-" + weight.ToStr() + ".ttf"
    node.size = size
    return node
end function

function styled(id as string, weight as integer, size as integer, color as string) as object
    label = m.top.findNode(id)
    label.font = font(weight, size)
    label.color = color
    return label
end function

function addText(parent as object, text as string, x as integer, y as integer, width as integer, weight as integer, size as integer, color as string, align = "left" as string) as object
    label = parent.createChild("Label")
    label.font = font(weight, size)
    label.color = color
    label.width = width
    label.height = Int(size * 1.4)
    label.vertAlign = "center"
    label.horizAlign = align
    label.ellipsisText = "…"
    label.text = text
    label.translation = [x, y]
    return label
end function

sub addArt(parent as object, name as string, color as string)
    bounds = m.art[name]
    picture = parent.createChild("Poster")
    picture.uri = "pkg:/images/ring/" + name + ".png"
    picture.width = bounds[2]
    picture.height = bounds[3]
    picture.translation = [bounds[0], bounds[1]]
    picture.blendColor = color
end sub

sub clear(group as object)
    group.removeChildrenIndex(group.getChildCount(), 0)
end sub

' ---------- the clock ----------
sub buildMinutes()
    group = m.top.findNode("minutes")
    for i = 0 to 59
        addArt(group, "minute-" + i.ToStr(), m.color.quiet)
    end for
    m.minutes = group
end sub

sub onTick()
    moment = localNow()
    minute = moment.GetMinutes()
    if minute = m.minuteShown then return
    m.minuteShown = minute
    m.clock.text = clockText(moment)
    m.date.text = moment.GetWeekday() + ", " + monthShort(moment.GetMonth()) + " " + moment.GetDayOfMonth().ToStr()
    for i = 0 to 59
        color = m.color.quiet
        if i <= minute then color = m.color.cyan
        m.minutes.getChild(i).blendColor = color
    end for
    ' Move everything a few pixels now and then so nothing sits still on the panel for hours.
    spots = [[0, 0], [5, 3], [-4, 5], [-6, -3], [4, -5]]
    m.stage.translation = spots[Int(minute / 3) mod 5]
    draw() ' dates and "is this old?" checks depend on the time
end sub

' ---------- the feed ----------
sub onResult()
    result = m.task.result
    if result.code = 200
        m.feed = result.feed
        m.updatedAt = localNow()
        m.problem = ""
    else if result.code = 400 or result.code = 401 or result.code = 403
        ' The hub no longer accepts this TV, so stop showing its last answer.
        m.feed = invalid
        m.problem = "This TV is disconnected from your hub"
    else if m.updatedAt <> invalid
        m.problem = "Not updating since " + clockText(m.updatedAt)
    else
        m.problem = "Can't reach your hub yet, trying again every minute"
    end if
    draw()
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if press and key = "OK" and m.task <> invalid
        m.task.refresh = true
        return true
    end if
    return false
end function

' ---------- drawing ----------
sub draw()
    if m.feed = invalid
        feed = { projects: [], working: [], next: [], deadlines: [] }
        m.count.text = ""
        m.countText.text = ""
    else
        feed = m.feed
        needs = whole(feed.needs_you)
        m.count.text = needs.ToStr()
        if needs = 0
            m.countText.text = "all clear"
            m.countText.color = m.color.mint
        else
            m.countText.text = plural(needs, "needs you", "need you")
            m.countText.color = m.color.gold
        end if
    end if
    drawRing(listOf(feed.projects))
    drawLists(feed)
    drawLab(feed.lab)
    drawStatus()
end sub

sub drawRing(projects as object)
    clear(m.slices)
    total = projects.Count()
    if total > 12 then total = 12
    busy = false
    for i = 0 to total - 1
        project = projects[i]
        needs = whole(project.needs)
        working = whole(project.working)
        stuck = whole(project.stuck)
        slice = total.ToStr() + "-" + i.ToStr()

        color = m.color.quiet
        if needs > 0
            color = m.color.gold
        else if stuck > 0
            color = m.color.coral
        end if
        lit = needs > 0 or stuck > 0
        if lit then addArt(m.slices, "lit-" + slice, color) else addArt(m.slices, "dim-" + slice, color)
        if working > 0
            addArt(m.slices, "work-" + slice, m.color.cyan)
            busy = true
        end if

        angle = i * 6.283185 / total
        labelColor = m.color.mist
        if lit or working > 0 then labelColor = m.color.ice
        addProjectName(words(project.name), needs + stuck, angle, labelColor, color)
    end for
    ' The crimson ring only turns while an AI really is working.
    if busy <> m.busy
        m.busy = busy
        if busy then m.spinner.control = "start" else m.spinner.control = "stop"
    end if
end sub

sub addProjectName(name as string, count as integer, angle as float, color as string, countColor as string)
    x = m.center + 300 * sin(angle)
    y = m.center - 300 * cos(angle)
    label = m.slices.createChild("LayoutGroup")
    label.layoutDirection = "horiz"
    label.itemSpacings = [12]
    label.vertAlignment = "center"
    label.horizAlignment = "center"
    if sin(angle) > 0.2 then label.horizAlignment = "left"
    if sin(angle) < -0.2 then label.horizAlignment = "right"
    label.translation = [x, y - 22 * cos(angle)]
    parts = [[name, color]]
    if count > 0 then parts.push([count.ToStr(), countColor])
    for each part in parts
        text = label.createChild("Label")
        text.font = font(600, 36)
        text.color = part[1]
        text.text = part[0]
    end for
end sub

sub drawLists(feed as object)
    clear(m.lists)
    if m.feed = invalid
        addText(m.lists, m.problem, 0, 250, 700, 600, 44, m.color.ice).wrap = true
        m.lists.getChild(0).height = 200
        return
    end if

    y = heading("Working now", 0)
    working = listOf(feed.working)
    if working.Count() = 0
        addText(m.lists, "Nothing running", 0, y, 700, 500, 44, m.color.mist)
        y = y + 66
    end if
    for i = 0 to lesser(working.Count(), 2) - 1
        job = working[i]
        title = addText(m.lists, jobTitle(job), 0, y, 700, 600, 48, m.color.ice)
        if working.Count() = 1
            ' One job on its own has room for a second line.
            title.height = 0
            title.wrap = true
            title.maxLines = 2
            if title.boundingRect().height > 90 then y = y + 60
        end if
        by = words(job.who)
        if words(job.project) <> "" then by = by + ", for " + words(job.project)
        addText(m.lists, by, 0, y + 62, 700, 500, 36, m.color.cyan)
        y = y + 122
    end for

    ' With two jobs running there is only room for two of the others.
    room = 3
    if working.Count() > 1 then room = 2
    upNext = listOf(feed.next)
    y = heading("Next up", y + 30)
    if upNext.Count() = 0
        row("Nothing waiting", "", y, m.color.mist)
        y = y + 56
    end if
    for i = 0 to lesser(upNext.Count(), room) - 1
        row(jobTitle(upNext[i]), words(upNext[i].project), y, m.color.ice)
        y = y + 56
    end for

    deadlines = listOf(feed.deadlines)
    y = heading("Deadlines", y + 30)
    if deadlines.Count() = 0
        row("Nothing coming up", "", y, m.color.mist)
    end if
    for i = 0 to lesser(deadlines.Count(), room) - 1
        title = words(deadlines[i].title)
        if title = "" then title = words(deadlines[i].project)
        row(title, deadlineText(words(deadlines[i].date)), y, m.color.ice)
        y = y + 56
    end for
end sub

function lesser(a as integer, b as integer) as integer
    if a < b then return a
    return b
end function

function heading(text as string, y as integer) as integer
    addText(m.lists, text, 0, y, 700, 500, 34, m.color.mist)
    return y + 50
end function

sub row(name as string, side as string, y as integer, color as string)
    wide = 700
    if side <> "" then wide = 440
    addText(m.lists, name, 0, y, wide, 500, 40, color)
    if side <> "" then addText(m.lists, side, 450, y, 250, 500, 36, m.color.mist, "right")
end sub

sub drawLab(lab as object)
    clear(m.lab)
    if lab = invalid then return
    ' The HP reports every 5 minutes. After 15 of silence, don't claim anything is up.
    age = CreateObject("roDateTime").AsSeconds() - isoSeconds(words(lab.reported_at))
    old = m.config.mode = "live" and age > 900
    line = m.lab.createChild("LayoutGroup")
    line.layoutDirection = "horiz"
    line.vertAlignment = "center"
    gaps = []
    for each app in listOf(lab.apps)
        gaps.append([14, 44])
    end for
    line.itemSpacings = gaps
    line.translation = [0, 25]
    for each app in listOf(lab.apps)
        dot = line.createChild("Poster")
        dot.uri = "pkg:/images/dot.png"
        dot.width = 20
        dot.height = 20
        text = line.createChild("Label")
        text.font = font(500, 34)
        text.color = m.color.mist
        text.text = words(app.name)
        if old
            dot.blendColor = m.color.quiet
        else if app.up = true
            dot.blendColor = m.color.mint
        else
            dot.blendColor = m.color.coral
            text.text = text.text + " is down"
            text.color = m.color.coral
        end if
    end for
    if old
        text = line.createChild("Label")
        text.font = font(500, 34)
        text.color = m.color.mist
        text.text = "Lab not reporting"
    end if
end sub

sub drawStatus()
    m.status.color = m.color.mist
    if m.config.mode <> "live"
        m.status.text = "Sample data"
        m.status.color = m.color.coral
    else if m.problem <> ""
        m.status.text = m.problem
        if m.updatedAt <> invalid then m.status.color = m.color.coral
        if m.feed = invalid then m.status.text = "" ' already said in the middle of the screen
    else
        m.status.text = "Updated " + clockText(m.updatedAt)
    end if
end sub
