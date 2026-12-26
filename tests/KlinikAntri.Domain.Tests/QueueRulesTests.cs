using KlinikAntri.Domain;

namespace KlinikAntri.Domain.Tests;

public class QueueRulesTests
{
    private static readonly DateTimeOffset Start = new(2027, 1, 4, 1, 0, 0, TimeSpan.Zero); // 08:00 WIB

    private static Ticket T(int number, TicketStatus status = TicketStatus.Waiting, int? position = null) => new()
    {
        Id = number, Number = number, Code = $"A-{number:000}",
        Position = position ?? QueueRules.InitialPosition(number), Status = status,
    };

    [Fact]
    public void Next_to_call_is_the_first_checked_in_patient_not_the_lowest_number()
    {
        // A-001 booked but not here yet, A-002 is already done, A-003 is waiting.
        var tickets = new[] { T(1, TicketStatus.Booked), T(2, TicketStatus.Done), T(3), T(4) };
        Assert.Equal(3, QueueRules.NextToCall(tickets)!.Number);
    }

    [Fact]
    public void Next_to_call_follows_position_so_moved_patients_keep_their_new_place()
    {
        var tickets = new[] { T(5, position: 9000), T(6, position: 6000), T(7, position: 7000) };
        Assert.Equal(6, QueueRules.NextToCall(tickets)!.Number);
    }

    [Fact]
    public void Nobody_to_call_when_no_one_checked_in()
    {
        Assert.Null(QueueRules.NextToCall([T(1, TicketStatus.Booked), T(2, TicketStatus.Cancelled)]));
    }

    [Fact]
    public void Returning_patient_goes_after_the_next_two_waiting_patients()
    {
        var skipped = T(2, TicketStatus.Skipped);
        var tickets = new[] { T(1, TicketStatus.Done), skipped, T(3), T(4), T(5) };

        var position = QueueRules.ReturnPosition(tickets, skipped.Id);
        skipped.Requeue(position);

        var order = QueueRules.Waiting(tickets).Select(t => t.Number);
        Assert.Equal([3, 4, 2, 5], order);
    }

    [Fact]
    public void Returning_patient_goes_last_when_fewer_than_two_are_waiting()
    {
        var skipped = T(2, TicketStatus.Skipped);
        var tickets = new[] { skipped, T(3) };
        skipped.Requeue(QueueRules.ReturnPosition(tickets, skipped.Id));
        Assert.Equal([3, 2], QueueRules.Waiting(tickets).Select(t => t.Number));
    }

    [Fact]
    public void Returning_patient_with_empty_queue_is_placed_after_everyone_seen()
    {
        var skipped = T(2, TicketStatus.Skipped);
        var tickets = new[] { T(1, TicketStatus.Done), skipped, T(3, TicketStatus.Done) };
        Assert.True(QueueRules.ReturnPosition(tickets, skipped.Id) > QueueRules.InitialPosition(3));
    }

    [Fact]
    public void Two_returning_patients_keep_the_order_they_came_back_in()
    {
        var first = T(1, TicketStatus.Skipped);
        var second = T(2, TicketStatus.Skipped);
        var tickets = new[] { first, second, T(3), T(4), T(5), T(6) };

        first.Requeue(QueueRules.ReturnPosition(tickets, first.Id));   // after 3, 4
        second.Requeue(QueueRules.ReturnPosition(tickets, second.Id)); // after 3, 4 again, so before 1

        Assert.Equal([3, 4, 2, 1, 5, 6], QueueRules.Waiting(tickets).Select(t => t.Number));
    }

    [Fact]
    public void On_time_check_in_keeps_the_patients_own_number()
    {
        var late = T(6, TicketStatus.Booked);
        var tickets = new[] { Called(4), T(5), late };
        Assert.Equal(late.Position, QueueRules.CheckInPosition(late, tickets));
    }

    [Fact]
    public void Late_check_in_does_not_jump_ahead_of_people_already_waiting()
    {
        // A-002 booked online but arrives after the doctor already called A-004.
        var late = T(2, TicketStatus.Booked);
        var tickets = new[] { T(1, TicketStatus.Done), late, T(3, TicketStatus.Done), Called(4), T(5), T(6), T(7) };

        late.CheckIn(Start, QueueRules.CheckInPosition(late, tickets));

        Assert.Equal([5, 6, 2, 7], QueueRules.Waiting(tickets).Select(t => t.Number));
    }

    [Fact]
    public void Average_uses_planned_minutes_until_three_patients_are_done()
    {
        var tickets = new[] { Done(1, 20), Done(2, 20) };
        Assert.Equal(10, QueueRules.AverageServiceMinutes(tickets, 10));
    }

    [Fact]
    public void Average_uses_the_last_five_finished_patients()
    {
        var tickets = new[] { Done(1, 40), Done(2, 12), Done(3, 12), Done(4, 18), Done(5, 12), Done(6, 6) };
        // The 40-minute patient (oldest) is outside the last five.
        Assert.Equal(12, QueueRules.AverageServiceMinutes(tickets, 10));
    }

    [Fact]
    public void Average_ignores_absurd_values()
    {
        var tickets = new[] { Done(1, 1), Done(2, 1), Done(3, 1) };
        Assert.Equal(3, QueueRules.AverageServiceMinutes(tickets, 10));
    }

    [Fact]
    public void Estimate_before_the_session_counts_everyone_booked_ahead()
    {
        var me = T(4, TicketStatus.Booked);
        var tickets = new[] { T(1, TicketStatus.Booked), T(2, TicketStatus.Booked), T(3, TicketStatus.Cancelled), me };

        var eta = QueueRules.EstimateCall(me, tickets, Start, Start.AddHours(-2), plannedMinutes: 10);

        Assert.Equal(2, QueueRules.Ahead(me, tickets, sessionStarted: false));
        Assert.Equal(Start.AddMinutes(20), eta);
    }

    [Fact]
    public void Estimate_during_the_session_counts_only_patients_who_are_here()
    {
        var now = Start.AddMinutes(30);
        var me = T(6);
        var serving = new Ticket { Id = 3, Number = 3, Position = 3000, Status = TicketStatus.Serving, CalledAt = now.AddMinutes(-6), ServingAt = now.AddMinutes(-4) };
        var tickets = new[] { T(1, TicketStatus.Done), T(2, TicketStatus.Booked), serving, T(4), T(5), me };

        // 6 minutes left for the patient inside + 2 waiting ahead * 10 = 26 -> rounded up to 30.
        var eta = QueueRules.EstimateCall(me, tickets, Start, now, plannedMinutes: 10);

        Assert.Equal(2, QueueRules.Ahead(me, tickets, sessionStarted: true));
        Assert.Equal(now.AddMinutes(30), eta);
    }

    [Fact]
    public void No_estimate_once_called_or_finished()
    {
        var called = Called(1);
        Assert.Null(QueueRules.EstimateCall(called, [called], Start, Start, 10));
        var cancelled = T(2, TicketStatus.Cancelled);
        Assert.Null(QueueRules.EstimateCall(cancelled, [cancelled], Start, Start, 10));
    }

    private static Ticket Called(int number) =>
        new() { Id = number, Number = number, Code = $"A-{number:000}", Position = QueueRules.InitialPosition(number), Status = TicketStatus.Called, CalledAt = Start };

    private static Ticket Done(int number, int minutes)
    {
        var serving = Start.AddMinutes(number * 30);
        return new Ticket
        {
            Id = number, Number = number, Position = QueueRules.InitialPosition(number), Status = TicketStatus.Done,
            CalledAt = serving, ServingAt = serving, DoneAt = serving.AddMinutes(minutes),
        };
    }
}
