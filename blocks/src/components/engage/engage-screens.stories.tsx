import type { Meta, StoryObj } from "@storybook/react-vite";
import { DeviceFrame } from "./device-frame";
import { CalendarScreen, ContactsScreen, MailScreen, MessagesScreen } from "./engage-screens";

const meta = {
  title: "Engage/Screens",
  parameters: { layout: "centered", docs: { description: { component: "Full screens at each form factor. `Responsive` is a resizable frame: drag its bottom-right corner to watch phone → tablet → desktop switch." } } },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const MailPhone: Story = { render: () => <DeviceFrame device="phone"><MailScreen /></DeviceFrame> };
export const MailPhoneThreadOpen: Story = { render: () => <DeviceFrame device="phone"><MailScreen openThread="t1" /></DeviceFrame> };
export const MailTablet: Story = { render: () => <DeviceFrame device="tablet"><MailScreen openThread="t1" /></DeviceFrame> };
export const MailDesktop: Story = { render: () => <DeviceFrame device="desktop"><MailScreen openThread="t1" /></DeviceFrame> };
export const MailInviteDesktop: Story = { render: () => <DeviceFrame device="desktop"><MailScreen openThread="t2" /></DeviceFrame> };
export const Responsive: Story = { parameters: { layout: "fullscreen" }, render: () => <div className="p-6"><DeviceFrame device="fluid"><MailScreen openThread="t1" /></DeviceFrame></div> };

export const CalendarPhone: Story = { render: () => <DeviceFrame device="phone"><CalendarScreen /></DeviceFrame> };
export const CalendarTablet: Story = { render: () => <DeviceFrame device="tablet"><CalendarScreen /></DeviceFrame> };
export const CalendarDesktopMonth: Story = { render: () => <DeviceFrame device="desktop"><CalendarScreen view="month" /></DeviceFrame> };
export const CalendarDesktopWeek: Story = { render: () => <DeviceFrame device="desktop"><CalendarScreen view="week" /></DeviceFrame> };
export const CalendarDesktopDay: Story = { render: () => <DeviceFrame device="desktop"><CalendarScreen view="day" /></DeviceFrame> };
export const CalendarDesktopAgenda: Story = { render: () => <DeviceFrame device="desktop"><CalendarScreen view="agenda" /></DeviceFrame> };

export const ContactsPhone: Story = { render: () => <DeviceFrame device="phone"><ContactsScreen /></DeviceFrame> };
export const ContactsDesktop: Story = { render: () => <DeviceFrame device="desktop"><ContactsScreen /></DeviceFrame> };

export const MessagesPhone: Story = { render: () => <DeviceFrame device="phone"><MessagesScreen /></DeviceFrame> };
export const MessagesTablet: Story = { render: () => <DeviceFrame device="tablet"><MessagesScreen /></DeviceFrame> };
