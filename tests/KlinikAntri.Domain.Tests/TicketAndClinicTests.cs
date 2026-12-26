using KlinikAntri.Domain;

namespace KlinikAntri.Domain.Tests;

public class TicketTests
{
    private static readonly DateTimeOffset Now = new(2027, 1, 4, 2, 0, 0, TimeSpan.Zero);

    private static Ticket New(TicketStatus status = TicketStatus.Booked) =>
        new() { Id = 1, Number = 7, Code = "A-007", Position = 7000, Status = status };

    [Fact]
    public void Full_visit_records_every_step()
    {
        var t = New();
        t.CheckIn(Now, 7000);
        t.Call(Now.AddMinutes(10));
        t.Recall();
        t.StartServing(Now.AddMinutes(12));
        t.Finish(Now.AddMinutes(20), "Kontrol 1 minggu lagi");

        Assert.Equal(TicketStatus.Done, t.Status);
        Assert.Equal(2, t.CallCount);
        Assert.Equal(Now, t.CheckedInAt);
        Assert.Equal(Now.AddMinutes(10), t.CalledAt);
        Assert.Equal(Now.AddMinutes(20), t.DoneAt);
        Assert.Equal("Kontrol 1 minggu lagi", t.Notes);
    }

    [Theory]
    [InlineData(TicketStatus.Booked)]      // must check in first
    [InlineData(TicketStatus.Called)]      // already called
    [InlineData(TicketStatus.Done)]
    [InlineData(TicketStatus.Cancelled)]
    public void Only_waiting_patients_can_be_called(TicketStatus status)
    {
        var e = Assert.Throws<DomainException>(() => New(status).Call(Now));
        Assert.Equal("invalid_transition", e.Code);
        Assert.Contains("A-007", e.Message);
    }

    [Fact]
    public void Cannot_finish_without_starting_the_exam()
    {
        var t = New(TicketStatus.Called);
        Assert.Throws<DomainException>(() => t.Finish(Now, ""));
    }

    [Fact]
    public void Called_patient_who_does_not_come_is_skipped_and_can_return()
    {
        var t = New(TicketStatus.Called);
        t.Skip();
        Assert.Equal(TicketStatus.Skipped, t.Status);
        t.Requeue(9500);
        Assert.Equal(TicketStatus.Waiting, t.Status);
        Assert.Equal(9500, t.Position);
    }

    [Theory]
    [InlineData(TicketStatus.Booked, true)]
    [InlineData(TicketStatus.Waiting, true)]
    [InlineData(TicketStatus.Called, false)] // the doctor is already calling: skip instead
    [InlineData(TicketStatus.Serving, false)]
    [InlineData(TicketStatus.Done, false)]
    public void Cancel_only_before_being_called(TicketStatus status, bool allowed)
    {
        var t = New(status);
        if (allowed)
        {
            t.Cancel(Now, "Sudah sembuh");
            Assert.Equal(TicketStatus.Cancelled, t.Status);
            Assert.Equal("Sudah sembuh", t.CancelReason);
        }
        else
        {
            Assert.Throws<DomainException>(() => t.Cancel(Now, "x"));
        }
    }

    [Fact]
    public void Ticket_codes_are_padded()
    {
        Assert.Equal("A-007", Ticket.FormatCode("A", 7));
        Assert.Equal("C-120", Ticket.FormatCode("C", 120));
    }
}

public class ClinicRulesTests
{
    private static readonly ClinicTime Jakarta = ClinicTime.FromId("Asia/Jakarta");

    // Monday 4 January 2027, 08:00-12:00 WIB (01:00-05:00 UTC).
    private static Session S(int days = 0) =>
        new() { Date = new DateOnly(2027, 1, 4).AddDays(days), Start = new TimeOnly(8, 0), End = new TimeOnly(12, 0), Quota = 10 };

    private static DateTimeOffset Wib(int day, int hour, int minute = 0) => new(2027, 1, day, hour, minute, 0, TimeSpan.FromHours(7));

    [Fact]
    public void Clinic_dates_follow_local_time_not_utc()
    {
        // 06:30 WIB is still the previous day in UTC.
        Assert.Equal(new DateOnly(2027, 1, 4), Jakarta.Today(Wib(4, 6, 30)));
        Assert.Equal(Wib(4, 8), Jakarta.StartOf(S()));
    }

    [Fact]
    public void Session_state_follows_the_clock()
    {
        Assert.Equal(SessionState.Upcoming, BookingRules.State(S(), Jakarta, Wib(4, 7, 59)));
        Assert.Equal(SessionState.Running, BookingRules.State(S(), Jakarta, Wib(4, 8)));
        Assert.Equal(SessionState.Ended, BookingRules.State(S(), Jakarta, Wib(4, 12)));
    }

    [Fact]
    public void Online_booking_closes_30_minutes_before_the_end()
    {
        Assert.True(BookingRules.OnlineOpen(S(), Jakarta, Wib(4, 11, 29)));
        Assert.False(BookingRules.OnlineOpen(S(), Jakarta, Wib(4, 11, 30)));
    }

    [Fact]
    public void Online_booking_opens_seven_days_ahead()
    {
        Assert.True(BookingRules.OnlineOpen(S(6), Jakarta, Wib(4, 9)));
        Assert.False(BookingRules.OnlineOpen(S(7), Jakarta, Wib(4, 9)));
    }

    [Fact]
    public void Desk_opens_an_hour_before_the_session()
    {
        Assert.False(BookingRules.DeskOpen(S(), Jakarta, Wib(4, 6, 59)));
        Assert.True(BookingRules.DeskOpen(S(), Jakarta, Wib(4, 7)));
        Assert.False(BookingRules.DeskOpen(S(), Jakarta, Wib(4, 12)));
    }

    [Fact]
    public void Doctor_can_call_only_on_the_day_until_closed()
    {
        var s = S();
        Assert.True(BookingRules.CallingOpen(s, Jakarta, Wib(4, 12, 30))); // running late is fine
        Assert.False(BookingRules.CallingOpen(s, Jakarta, Wib(5, 8)));
        s.ClosedAt = Wib(4, 13);
        Assert.False(BookingRules.CallingOpen(s, Jakarta, Wib(4, 12, 30)));
    }

    [Fact]
    public void Cancelled_tickets_free_their_place_in_the_quota()
    {
        var tickets = new[]
        {
            new Ticket { Status = TicketStatus.Done }, new Ticket { Status = TicketStatus.NoShow },
            new Ticket { Status = TicketStatus.Cancelled }, new Ticket { Status = TicketStatus.Booked },
        };
        Assert.Equal(3, BookingRules.Taken(tickets));
    }
}
