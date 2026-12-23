# User guide

How to do everyday things in the app. Words in **bold** are what you see on screen. For the rules behind them, see [`spec.md`](./spec.md).

## The idea

- A **location** is where money is: Checking, a card, cash. Work, a shop or someone else's account are *outside* locations.
- A **bucket** is what the money is for: Weekly spending, Monthly bills, Mortgage savings. **Unassigned** is money without a job yet.
- A **movement** takes money from one location and bucket to another. Income, spending, transfers and card payments are all movements.

| What happened | From | To |
| --- | --- | --- |
| You got paid | Work / any bucket | Checking / Unassigned |
| You set money aside for bills | Checking / Unassigned | Checking / Monthly bills |
| You bought groceries with a card | Card / Weekly spending | Spent / a bucket that says what on |
| You moved money to savings | Checking / Mortgage savings | Savings / Mortgage savings |
| You paid the card | Checking / Weekly spending | Card / Weekly spending |

Only money that goes to **Spent** counts as spent.

## Add a movement

1. Home → **Add movement**.
2. Type the amount, then choose the location and bucket on each side. If a bucket isn't in the list, choose **Another bucket…**.
3. Between two currencies, type both amounts. The app works out the rate.
4. Check the date, add a note if you like, and tap **Save movement**.

**Made a mistake?** Open the movement from Home or History. **Edit** saves a corrected version; **Undo** sends the same amount back. History keeps both.

## Pay a credit card

A card's balance goes below zero as you spend: that's what you owe. A payment is a movement from Checking to the card.

Use **the same bucket on both sides**, the one you spent from on the card. The payment then moves money between places without changing what the bucket holds in total.

### Plan several payments

For example, the same payment every week for 4 weeks:

1. Home → **Plan**, beside Coming up, and keep **Bill or transfer**.
2. Give it a name, like "Card payment", and about how much each payment is.
3. From Checking, to the card.
4. **First**: the date of the first payment.
5. **Repeats**: **Weekly**, every 1 week.
6. **Ends**: **After**, and 4 in **How many times**.
7. **Save plan**.

If the amounts differ, correct each one when you record it, or make one plan per payment with **Repeats** set to **Once**.

## Coming up

Home lists what's planned for **the next two weeks**, plus anything overdue. Later dates appear as they get closer. A plan is only a reminder: no money moves until you record it.

Tap one to:

- **Record it**: opens the movement filled in. Correct the amount or date, then save.
- **Move to** another date, for this time only.
- **Skip this time**. The rest of the plan stays.
- **Edit plan**, where **Stop this plan** ends it.

You can also plan from Add movement by switching to **Later**.

## Cover it later

Use a cover when money leaves one place now and you'll put it back from another. For example, you spend on the Mexican card and cover it from US Checking.

**One time:** turn on **Cover it later** in Add movement, or tap it in the pop-up after saving. Choose where the money **Will come from** and **By** when. If that place already has an open cover, you can add to it instead.

**Every week, month or year:**

1. Home → **Plan** → **Cover later**.
2. **Goes back to**: the place you spend from.
3. **Repeats**: Weekly, Monthly or Yearly. There's no amount to type.
4. **Will come from**, and **First due**.
5. **Save cover**.

Each period then covers everything that left that place, less anything that came back in. Add movement says **Covered by itself** when you spend from there.

When it's due, open it in Coming up and tap **Record it**. Put back only part and the rest stays due. **Don't cover it** skips it.

## Borrow from a bucket

1. Buckets → **New loan**.
2. **Taken**: how much, from which bucket, and where it went.
3. **Paid back**: **All at once** or **In payments**.
4. **Save loan**.

Payments show in Coming up. For one outside the plan, open the loan and tap **Record a payment**.

## Shortcuts

A shortcut fills in Add movement for something you do often. You still check it and save.

- **Make one:** **Save as shortcut** in Add movement or in the pop-up after saving, or Settings → **Shortcuts** → **New shortcut**.
- **Keep this amount:** turn it on for something fixed, like rent. Otherwise you type the amount each time.
- **Show in Add movement:** turn it off for one you only want on Home.
- **On Home:** **No**, **Always** or **On a schedule**. With a schedule it shows from its day for the number of **Days on Home**, until you use it or tap × (Not now).

In Settings → **Shortcuts**, the arrows change their order. Open one to edit or archive it.

## Give a bucket a plan

In New bucket, or a bucket's **Edit**, choose a **Target**:

- **By date:** an amount by a day, like $6,000 by June.
- **Repeats:** an amount every so often, like insurance every 6 months.
- **Items:** several bills in one bucket, like phone and internet.

The bucket then shows how much to **Save each week**, and whether you're ahead or behind this week.

## Count

Counting checks the app against what's really there.

1. Home → **Count**, and choose the location.
2. Compare what **The app expects** with your bank or wallet, and type what's really there.
3. If they differ, add movements under **Balance it** until nothing is left. Forgot to note some spending? Choose Spent and the bucket you spent from. Don't know? Leave it as a correction.
4. **Save count**.

## Keep your data safe

Your data lives on your device, so keep a copy somewhere else.

- **Google Drive:** Settings → **Sync** → **Connect Google Drive**. It syncs when you open the app and a few seconds after each change. If it says **Sign in to sync**, tap it: nothing syncs until you do. If two devices changed, you choose which copy to keep.
- **A backup file:** Settings → **Your data** → **Save a backup** or **Download a backup**. **Restore from backup** replaces everything on this device.
- **A new device:** on the first screen, choose **Get my data from Google Drive** or **Restore a backup instead**.

Keep the app open in **one tab or window at a time**. Your data can only be open in one.

When **New version available** shows, tap **Reload** to get it.

## The previous version

Settings → **Version** → **Use the previous version**. Each version has its own data, and switching changes neither.
