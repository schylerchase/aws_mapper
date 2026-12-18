// Compiled into a fresh helper process per interaction. Only enumerate Mapper's threads.
public partial class MapperWindows {
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint process);
 [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint tid,Visitor callback,IntPtr data);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,int command);
 [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent,IntPtr child);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,System.Text.StringBuilder text,int len);
 static IntPtr main,selected;
 static uint processId;
 static string expected;

 static bool SameProcess(IntPtr h) {
   uint pid;
   return h!=IntPtr.Zero && GetWindowThreadProcessId(h,out pid)!=0 && pid==processId;
 }
 static void CheckMain() {
   if(!SameProcess(main)||!IsWindowVisible(main)||!Class(main).StartsWith("Chrome_WidgetWin"))
     throw new Exception("Verified Mapper window disappeared");
 }
 public static void Bind(IntPtr window,uint pid) {
   if(pid==0 || main!=IntPtr.Zero)throw new Exception("Invalid Mapper identity");
   main=window;
   processId=pid;
   CheckMain();
 }
 static bool Owned(IntPtr h) {
   const int GW_OWNER=4;
   for(int depth=0;depth<8 && SameProcess(h);depth++){
     h=GetWindow(h,GW_OWNER);
     if(h==main)return true;
   }
   return false;
 }
 static IntPtr SingleDialog() {
   CheckMain();
   var found=IntPtr.Zero;
   bool ambiguous=false;
   using(var process=System.Diagnostics.Process.GetProcessById((int)processId)){
     foreach(System.Diagnostics.ProcessThread thread in process.Threads) {
       EnumThreadWindows((uint)thread.Id,delegate(IntPtr h,IntPtr ignored){
         if(!IsWindowVisible(h)||!IsWindowEnabled(h)||Class(h)!="#32770"||!SameProcess(h))return true;
         if(found!=IntPtr.Zero || !Owned(h))ambiguous=true;
         found=h;
         return true;
       },IntPtr.Zero);
     }
   }
   if(ambiguous)throw new Exception("Ambiguous or unrelated Mapper dialog");
   return found;
 }
 static string Title(IntPtr h) {
   var text=new System.Text.StringBuilder(256);
   GetWindowText(h,text,text.Capacity);
   return text.ToString();
 }
 public static bool Ready() {
   return SingleDialog()==IntPtr.Zero && IsWindowEnabled(main);
 }
 public static IntPtr SelectDialog(string title,IntPtr previous) {
   var h=SingleDialog();
   if(h==IntPtr.Zero||h==previous)return IntPtr.Zero;
   string name=Title(h);
   if(name.Length==0)return IntPtr.Zero;
   if(name!=title)throw new Exception("Unexpected Mapper dialog, expected "+title);
   selected=h;
   expected=title;
   return h;
 }
 public static void RequireDialog(IntPtr h) {
   if(h==IntPtr.Zero||h!=selected||SingleDialog()!=h||Title(h)!=expected)
     throw new Exception("Mapper dialog changed before input");
 }
 static bool IsControl(IntPtr dialog,IntPtr control) {
   return SameProcess(control)&&IsChild(dialog,control)&&IsWindowVisible(control)&&IsWindowEnabled(control);
 }
}
