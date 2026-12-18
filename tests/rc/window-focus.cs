// Compiled with the window ownership checks in dialog.ps1, in a short-lived PowerShell process.
public partial class MapperWindows {
 [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint size, time; }
 [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint process);
 public static string FocusBlock="no matching window";
 const int FocusIdleMs=10000;
 static bool Blocked(string reason) { FocusBlock=reason; return false; }
 public static bool CanRequestFocus(IntPtr window,uint expectedProcess) {
   uint process;
   var info=new LastInput { size=(uint)Marshal.SizeOf(typeof(LastInput)) };
   if(!(GetWindowThreadProcessId(window,out process)!=0 && process==expectedProcess))return Blocked("owner mismatch");
   if(!IsWindowEnabled(window))return Blocked("window disabled");
   if(!IsWindowVisible(window))return Blocked("window hidden");
   if(!GetLastInputInfo(ref info))return Blocked("input status unavailable");
   int elapsed=unchecked(Environment.TickCount-(int)info.time);
   if(elapsed<FocusIdleMs)return Blocked("recent input ("+elapsed+" ms idle, need "+FocusIdleMs+" ms)");
   FocusBlock="waiting for foreground";
   return true;
 }
 [StructLayout(LayoutKind.Sequential)] struct Rect { public int left,top,right,bottom; }
 [StructLayout(LayoutKind.Sequential)] struct GuiInfo {
   public int size,flags;
   public IntPtr active,focus,capture,menuOwner,moveSize,caret;
   public Rect caretRect;
 }
 [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
 [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint id,ref GuiInfo info);
 [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint id);
 [DllImport("user32.dll")] static extern bool GetUserObjectInformationW(IntPtr h,int index,out int value,int size,out int needed);

 static void CheckDesktop(IntPtr foreground) {
   int active,needed;
   var gui=new GuiInfo{size=Marshal.SizeOf(typeof(GuiInfo))};
   if(!GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()),6,out active,4,out needed)||active==0)
     throw new Exception("Inactive input desktop");
   if(GetForegroundWindow()!=foreground || !GetGUIThreadInfo(0,ref gui) || gui.capture!=IntPtr.Zero ||
      gui.menuOwner!=IntPtr.Zero || gui.moveSize!=IntPtr.Zero || (gui.flags&30)!=0)
     throw new Exception("Desktop focus, capture or menu changed");
   foreach(int key in new int[]{1,2,4,5,6,16,17,18,91,92})
     if(GetAsyncKeyState(key)<0)throw new Exception("Mouse button or modifier held");
 }

 public static void VerifyIdle(IntPtr window,uint pid,IntPtr foreground) {
   CheckDesktop(foreground);
   if(!CanRequestFocus(window,pid))throw new Exception("Mapper activation refused: "+FocusBlock);
 }
}
